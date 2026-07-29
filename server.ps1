param(
    [ValidateRange(1024, 65535)]
    [int]$Port = 4188,

    [string]$BindAddress = "0.0.0.0",

    [string]$TemporaryAccessCode = "",

    [switch]$NoBrowser
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = "Stop"

$projectRoot = [System.IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))
$localAppData = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
$dataDirectory = Join-Path $localAppData "AttendanceDashboardPrototype"
$backupDirectory = Join-Path $dataDirectory "backups"
$configPath = Join-Path $dataDirectory "config.json"
$statePath = Join-Path $dataDirectory "attendance-data.json"

New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null

function ConvertTo-JsonText {
    param([object]$Value)
    return ($Value | ConvertTo-Json -Depth 40 -Compress)
}

function Write-Utf8File {
    param(
        [string]$Path,
        [string]$Content
    )
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8)
}

function New-RandomBase64 {
    param([int]$ByteCount)
    $bytes = New-Object byte[] $ByteCount
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $generator.GetBytes($bytes)
    }
    finally {
        $generator.Dispose()
    }
    return [Convert]::ToBase64String($bytes)
}

function Get-CodeHash {
    param(
        [string]$Salt,
        [string]$Code
    )
    $saltBytes = [Convert]::FromBase64String($Salt)
    $codeBytes = [System.Text.Encoding]::UTF8.GetBytes($Code)
    $combined = New-Object byte[] ($saltBytes.Length + $codeBytes.Length)
    [Array]::Copy($saltBytes, 0, $combined, 0, $saltBytes.Length)
    [Array]::Copy($codeBytes, 0, $combined, $saltBytes.Length, $codeBytes.Length)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        return [Convert]::ToBase64String($sha.ComputeHash($combined))
    }
    finally {
        $sha.Dispose()
    }
}

function Test-FixedTimeEqual {
    param(
        [string]$Left,
        [string]$Right
    )
    try {
        $leftBytes = [Convert]::FromBase64String($Left)
        $rightBytes = [Convert]::FromBase64String($Right)
    }
    catch {
        return $false
    }
    if ($leftBytes.Length -ne $rightBytes.Length) {
        return $false
    }
    $difference = 0
    for ($index = 0; $index -lt $leftBytes.Length; $index++) {
        $difference = $difference -bor ($leftBytes[$index] -bxor $rightBytes[$index])
    }
    return ($difference -eq 0)
}

function New-AccessConfig {
    param([string]$Code)
    $salt = New-RandomBase64 -ByteCount 18
    return [ordered]@{
        version = 1
        salt = $salt
        codeHash = Get-CodeHash -Salt $salt -Code $Code
        createdAt = [DateTime]::UtcNow.ToString("o")
    }
}

if (Test-Path -LiteralPath $configPath) {
    $accessConfig = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
}
elseif ($TemporaryAccessCode) {
    $accessConfig = [pscustomobject](New-AccessConfig -Code $TemporaryAccessCode)
}
else {
    Write-Host ""
    Write-Host "First run: set a shared access code (at least 4 characters)." -ForegroundColor Cyan
    do {
        $secureCode = Read-Host "Access code" -AsSecureString
        $credential = New-Object System.Management.Automation.PSCredential("attendance", $secureCode)
        $plainCode = $credential.GetNetworkCredential().Password
        if ($plainCode.Length -lt 4) {
            Write-Host "The access code must contain at least 4 characters." -ForegroundColor Yellow
        }
    } while ($plainCode.Length -lt 4)

    $accessConfig = [pscustomobject](New-AccessConfig -Code $plainCode)
    Write-Utf8File -Path $configPath -Content (ConvertTo-JsonText -Value $accessConfig)
    $plainCode = $null
    Write-Host "The access code was stored as a one-way hash." -ForegroundColor Green
}

function Get-InitialState {
    return [ordered]@{
        revision = 0
        data = $null
        updatedAt = [DateTime]::UtcNow.ToString("o")
    }
}

function Read-State {
    if (-not (Test-Path -LiteralPath $statePath)) {
        return [pscustomobject](Get-InitialState)
    }
    try {
        return Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        $recoveryName = "corrupt-{0}.json" -f (Get-Date -Format "yyyyMMdd-HHmmss")
        Copy-Item -LiteralPath $statePath -Destination (Join-Path $backupDirectory $recoveryName)
        return [pscustomobject](Get-InitialState)
    }
}

function Save-State {
    param(
        [object]$Data,
        [int]$BaseRevision
    )
    $current = Read-State
    if ([int]$current.revision -ne $BaseRevision) {
        return [ordered]@{
            saved = $false
            conflict = $true
            current = $current
        }
    }

    $next = [ordered]@{
        revision = $BaseRevision + 1
        data = $Data
        updatedAt = [DateTime]::UtcNow.ToString("o")
    }

    if (Test-Path -LiteralPath $statePath) {
        $backupName = "attendance-r{0}-{1}.json" -f $current.revision, (Get-Date -Format "yyyyMMdd-HHmmss-fff")
        Copy-Item -LiteralPath $statePath -Destination (Join-Path $backupDirectory $backupName)
    }

    $temporaryPath = Join-Path $dataDirectory "attendance-data.tmp"
    Write-Utf8File -Path $temporaryPath -Content (ConvertTo-JsonText -Value $next)
    Move-Item -LiteralPath $temporaryPath -Destination $statePath -Force

    $backups = Get-ChildItem -LiteralPath $backupDirectory -File |
        Where-Object { $_.Name -like "attendance-r*.json" } |
        Sort-Object LastWriteTime -Descending
    if ($backups.Count -gt 20) {
        $backups | Select-Object -Skip 20 | Remove-Item -Force
    }

    return [ordered]@{
        saved = $true
        conflict = $false
        current = $next
    }
}

function Read-HttpRequest {
    param([System.Net.Sockets.NetworkStream]$Stream)

    $headerBuffer = New-Object System.Collections.Generic.List[byte]
    $sequence = New-Object System.Collections.Generic.Queue[byte]
    while ($headerBuffer.Count -lt 65536) {
        $value = $Stream.ReadByte()
        if ($value -lt 0) {
            break
        }
        $byteValue = [byte]$value
        $headerBuffer.Add($byteValue)
        $sequence.Enqueue($byteValue)
        if ($sequence.Count -gt 4) {
            [void]$sequence.Dequeue()
        }
        if ($sequence.Count -eq 4) {
            $ending = $sequence.ToArray()
            if ($ending[0] -eq 13 -and $ending[1] -eq 10 -and $ending[2] -eq 13 -and $ending[3] -eq 10) {
                break
            }
        }
    }

    if ($headerBuffer.Count -eq 0) {
        return $null
    }

    $headerText = [System.Text.Encoding]::ASCII.GetString($headerBuffer.ToArray())
    $lines = $headerText -split "\r\n"
    $requestLine = $lines[0] -split " "
    if ($requestLine.Count -lt 2) {
        throw "Malformed request"
    }

    $headers = @{}
    for ($index = 1; $index -lt $lines.Count; $index++) {
        if (-not $lines[$index]) {
            continue
        }
        $separator = $lines[$index].IndexOf(":")
        if ($separator -gt 0) {
            $name = $lines[$index].Substring(0, $separator).Trim().ToLowerInvariant()
            $value = $lines[$index].Substring($separator + 1).Trim()
            $headers[$name] = $value
        }
    }

    $contentLength = 0
    if ($headers.ContainsKey("content-length")) {
        $contentLength = [int]$headers["content-length"]
    }
    if ($contentLength -gt 10485760) {
        throw "Request body too large"
    }

    $bodyBytes = New-Object byte[] $contentLength
    $offset = 0
    while ($offset -lt $contentLength) {
        $read = $Stream.Read($bodyBytes, $offset, $contentLength - $offset)
        if ($read -le 0) {
            break
        }
        $offset += $read
    }

    return [ordered]@{
        method = $requestLine[0].ToUpperInvariant()
        target = $requestLine[1]
        headers = $headers
        body = [System.Text.Encoding]::UTF8.GetString($bodyBytes, 0, $offset)
    }
}

function Write-HttpResponse {
    param(
        [System.Net.Sockets.NetworkStream]$Stream,
        [int]$StatusCode,
        [string]$ContentType,
        [byte[]]$Body,
        [hashtable]$ExtraHeaders = @{}
    )

    $statusText = @{
        200 = "OK"
        204 = "No Content"
        400 = "Bad Request"
        401 = "Unauthorized"
        404 = "Not Found"
        405 = "Method Not Allowed"
        409 = "Conflict"
        413 = "Payload Too Large"
        500 = "Internal Server Error"
    }[$StatusCode]
    if (-not $statusText) {
        $statusText = "OK"
    }

    $headerLines = New-Object System.Collections.Generic.List[string]
    $headerLines.Add("HTTP/1.1 $StatusCode $statusText")
    $headerLines.Add("Content-Type: $ContentType")
    $headerLines.Add("Content-Length: $($Body.Length)")
    $headerLines.Add("Cache-Control: no-store")
    $headerLines.Add("X-Content-Type-Options: nosniff")
    $headerLines.Add("X-Frame-Options: DENY")
    $headerLines.Add("Referrer-Policy: no-referrer")
    $headerLines.Add("Connection: close")
    foreach ($key in $ExtraHeaders.Keys) {
        $headerLines.Add("$key`: $($ExtraHeaders[$key])")
    }
    $headerText = ($headerLines -join "`r`n") + "`r`n`r`n"
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headerText)
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($Body.Length -gt 0) {
        $Stream.Write($Body, 0, $Body.Length)
    }
    $Stream.Flush()
}

function Write-JsonResponse {
    param(
        [System.Net.Sockets.NetworkStream]$Stream,
        [int]$StatusCode,
        [object]$Value,
        [hashtable]$ExtraHeaders = @{}
    )
    $bytes = [System.Text.Encoding]::UTF8.GetBytes((ConvertTo-JsonText -Value $Value))
    Write-HttpResponse -Stream $Stream -StatusCode $StatusCode -ContentType "application/json; charset=utf-8" -Body $bytes -ExtraHeaders $ExtraHeaders
}

$sessions = @{}

function Get-Cookies {
    param([hashtable]$Headers)
    $cookies = @{}
    if (-not $Headers.ContainsKey("cookie")) {
        return $cookies
    }
    foreach ($part in ($Headers["cookie"] -split ";")) {
        $separator = $part.IndexOf("=")
        if ($separator -gt 0) {
            $cookies[$part.Substring(0, $separator).Trim()] = $part.Substring($separator + 1).Trim()
        }
    }
    return $cookies
}

function Test-Authenticated {
    param([hashtable]$Headers)
    $cookies = Get-Cookies -Headers $Headers
    if (-not $cookies.ContainsKey("attendance_session")) {
        return $false
    }
    $token = $cookies["attendance_session"]
    if (-not $sessions.ContainsKey($token)) {
        return $false
    }
    if ($sessions[$token] -lt [DateTime]::UtcNow) {
        $sessions.Remove($token)
        return $false
    }
    $sessions[$token] = [DateTime]::UtcNow.AddHours(12)
    return $true
}

function Get-LanAddresses {
    $addresses = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
        Where-Object {
            $_.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and
            -not [System.Net.IPAddress]::IsLoopback($_)
        } |
        ForEach-Object { $_.IPAddressToString }
    return @($addresses)
}

function Get-ContentType {
    param([string]$Extension)
    switch ($Extension.ToLowerInvariant()) {
        ".html" { return "text/html; charset=utf-8" }
        ".css" { return "text/css; charset=utf-8" }
        ".js" { return "application/javascript; charset=utf-8" }
        ".json" { return "application/json; charset=utf-8" }
        ".webmanifest" { return "application/manifest+json; charset=utf-8" }
        ".svg" { return "image/svg+xml" }
        ".png" { return "image/png" }
        ".ico" { return "image/x-icon" }
        default { return "application/octet-stream" }
    }
}

function Handle-Request {
    param(
        [object]$Request,
        [System.Net.Sockets.NetworkStream]$Stream
    )

    $targetPath = ($Request.target -split "\?")[0]
    $path = [Uri]::UnescapeDataString($targetPath)

    if ($path -eq "/api/health" -and $Request.method -eq "GET") {
        Write-JsonResponse -Stream $Stream -StatusCode 200 -Value @{
            ok = $true
            version = "0.1.1"
        }
        return
    }

    if ($path -eq "/api/session" -and $Request.method -eq "GET") {
        Write-JsonResponse -Stream $Stream -StatusCode 200 -Value @{
            authenticated = (Test-Authenticated -Headers $Request.headers)
        }
        return
    }

    if ($path -eq "/api/login" -and $Request.method -eq "POST") {
        try {
            $payload = $Request.body | ConvertFrom-Json
            $candidateHash = Get-CodeHash -Salt $accessConfig.salt -Code ([string]$payload.code)
            $matches = Test-FixedTimeEqual -Left $candidateHash -Right $accessConfig.codeHash
        }
        catch {
            $matches = $false
        }

        if (-not $matches) {
            Start-Sleep -Milliseconds 250
            Write-JsonResponse -Stream $Stream -StatusCode 401 -Value @{
                ok = $false
                message = "Invalid access code"
            }
            return
        }

        $token = (New-RandomBase64 -ByteCount 32).Replace("+", "-").Replace("/", "_").TrimEnd("=")
        $sessions[$token] = [DateTime]::UtcNow.AddHours(12)
        Write-JsonResponse -Stream $Stream -StatusCode 200 -Value @{ ok = $true } -ExtraHeaders @{
            "Set-Cookie" = "attendance_session=$token; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200"
        }
        return
    }

    if ($path -eq "/api/logout" -and $Request.method -eq "POST") {
        $cookies = Get-Cookies -Headers $Request.headers
        if ($cookies.ContainsKey("attendance_session")) {
            $sessions.Remove($cookies["attendance_session"])
        }
        Write-JsonResponse -Stream $Stream -StatusCode 200 -Value @{ ok = $true } -ExtraHeaders @{
            "Set-Cookie" = "attendance_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
        }
        return
    }

    if ($path.StartsWith("/api/") -and -not (Test-Authenticated -Headers $Request.headers)) {
        Write-JsonResponse -Stream $Stream -StatusCode 401 -Value @{
            ok = $false
            message = "Authentication required"
        }
        return
    }

    if ($path -eq "/api/info" -and $Request.method -eq "GET") {
        Write-JsonResponse -Stream $Stream -StatusCode 200 -Value @{
            version = "0.1.1"
            host = [System.Net.Dns]::GetHostName()
            port = $Port
            lanAddresses = @(Get-LanAddresses)
        }
        return
    }

    if ($path -eq "/api/state" -and $Request.method -eq "GET") {
        Write-JsonResponse -Stream $Stream -StatusCode 200 -Value (Read-State)
        return
    }

    if ($path -eq "/api/state" -and $Request.method -eq "PUT") {
        try {
            $payload = $Request.body | ConvertFrom-Json
            if ($null -eq $payload.data -or $null -eq $payload.data.members -or $null -eq $payload.data.events) {
                throw "Invalid state payload"
            }
            $result = Save-State -Data $payload.data -BaseRevision ([int]$payload.baseRevision)
            if ($result.conflict) {
                Write-JsonResponse -Stream $Stream -StatusCode 409 -Value $result
            }
            else {
                Write-JsonResponse -Stream $Stream -StatusCode 200 -Value $result.current
            }
        }
        catch {
            Write-JsonResponse -Stream $Stream -StatusCode 400 -Value @{
                ok = $false
                message = "Unable to save data: $($_.Exception.Message)"
            }
        }
        return
    }

    if ($path.StartsWith("/api/")) {
        Write-JsonResponse -Stream $Stream -StatusCode 404 -Value @{
            ok = $false
            message = "API route not found"
        }
        return
    }

    $allowedFiles = @{
        "/" = "index.html"
        "/index.html" = "index.html"
        "/styles.css" = "styles.css"
        "/app.js" = "app.js"
        "/service-worker.js" = "service-worker.js"
        "/manifest.webmanifest" = "manifest.webmanifest"
        "/icons/app-icon.svg" = "icons\app-icon.svg"
        "/icons/app-icon-180.png" = "icons\app-icon-180.png"
        "/icons/app-icon-192.png" = "icons\app-icon-192.png"
        "/icons/app-icon-512.png" = "icons\app-icon-512.png"
        "/vendor/xlsx.full.min.js" = "vendor\xlsx.full.min.js"
    }

    if (-not $allowedFiles.ContainsKey($path)) {
        $notFound = [System.Text.Encoding]::UTF8.GetBytes("Not found")
        Write-HttpResponse -Stream $Stream -StatusCode 404 -ContentType "text/plain; charset=utf-8" -Body $notFound
        return
    }

    $filePath = Join-Path $projectRoot $allowedFiles[$path]
    if (-not (Test-Path -LiteralPath $filePath)) {
        $notFound = [System.Text.Encoding]::UTF8.GetBytes("Not found")
        Write-HttpResponse -Stream $Stream -StatusCode 404 -ContentType "text/plain; charset=utf-8" -Body $notFound
        return
    }

    $fileBytes = [System.IO.File]::ReadAllBytes($filePath)
    $headers = @{}
    if ($path -eq "/" -or $path -eq "/index.html") {
        $headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
    }
    Write-HttpResponse -Stream $Stream -StatusCode 200 -ContentType (Get-ContentType -Extension ([System.IO.Path]::GetExtension($filePath))) -Body $fileBytes -ExtraHeaders $headers
}

$ipAddress = [System.Net.IPAddress]::Parse($BindAddress)
$listener = New-Object System.Net.Sockets.TcpListener($ipAddress, $Port)
$listener.Start()

$localUrl = "http://127.0.0.1:$Port/"
Write-Host ""
Write-Host "Attendance dashboard started" -ForegroundColor Green
Write-Host "Local URL: $localUrl" -ForegroundColor Cyan
foreach ($address in (Get-LanAddresses)) {
    Write-Host "LAN URL: http://$address`:$Port/" -ForegroundColor Cyan
}
Write-Host "Press Ctrl+C to stop. Closing this window stops sharing." -ForegroundColor DarkGray
Write-Host ""

if (-not $NoBrowser) {
    Start-Process $localUrl
}

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout = 15000
            $client.SendTimeout = 15000
            $stream = $client.GetStream()
            $request = Read-HttpRequest -Stream $stream
            if ($null -ne $request) {
                try {
                    Handle-Request -Request $request -Stream $stream
                }
                catch {
                    Write-JsonResponse -Stream $stream -StatusCode 500 -Value @{
                        ok = $false
                        message = "Internal server error"
                    }
                }
            }
        }
        finally {
            $client.Close()
        }
    }
}
finally {
    $listener.Stop()
}
