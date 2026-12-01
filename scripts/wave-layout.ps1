param([Parameter(Mandatory = $true)][string]$RequestBase64)
$ErrorActionPreference = 'Stop'
$socket = $null
$stream = $null
$reader = $null
$writer = $null
$phase = 'socket connection'

function Invoke-WaveRpc([string]$Command, $Data, [string]$Route = '') {
    $id = [guid]::NewGuid().ToString()
    $packet = @{ command = $Command; data = $Data; route = $Route; reqid = $id; timeout = 5000 }
    $writer.WriteLine(($packet | ConvertTo-Json -Depth 20 -Compress))
    while ($true) {
        $line = $reader.ReadLine()
        if ($null -eq $line) { throw 'Wave RPC disconnected.' }
        $message = $line | ConvertFrom-Json
        if ($message.resid -ne $id) { continue }
        if ($message.error) { throw "Wave $Command request failed." }
        if ($null -ne $message.data -or -not $message.cont) { return $message.data }
    }
}

try {
    if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'PowerShell 7 is required.' }
    $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($RequestBase64)) | ConvertFrom-Json
    if ($request.create.targetblockid -ne $env:WAVETERM_BLOCKID -or
        $request.create.tabid -ne $env:WAVETERM_TABID -or
        $request.focus.blockid -ne $env:WAVETERM_BLOCKID -or
        $request.focus.tabid -ne $env:WAVETERM_TABID -or
        $request.create.targetaction -notin @('splitleft', 'splitright')) { throw 'Invalid Wave layout anchor.' }

    $token = $env:WAVETERM_JWT
    if (-not $token) { throw 'Missing Wave terminal authentication.' }
    $encoded = $token.Split('.')[1].Replace('-', '+').Replace('_', '/')
    $encoded = $encoded.PadRight($encoded.Length + ((4 - $encoded.Length % 4) % 4), '=')
    $claims = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded)) | ConvertFrom-Json
    if ($claims.blockid -ne $env:WAVETERM_BLOCKID -or -not $claims.procroute -or $claims.conn) {
        throw 'Invalid Wave terminal authentication context.'
    }
    $socketPath = $claims.sock
    if ($socketPath.StartsWith('~/') -or $socketPath.StartsWith('~\')) { $socketPath = Join-Path $HOME $socketPath.Substring(2) }
    if (-not [IO.Path]::IsPathFullyQualified($socketPath)) { throw 'Invalid Wave socket path.' }

    # Windows Node IPC uses named pipes; Wave uses an AF_UNIX socket.
    $socket = [Net.Sockets.Socket]::new([Net.Sockets.AddressFamily]::Unix, [Net.Sockets.SocketType]::Stream, [Net.Sockets.ProtocolType]::Unspecified)
    $socket.Connect([Net.Sockets.UnixDomainSocketEndPoint]::new($socketPath))
    $stream = [Net.Sockets.NetworkStream]::new($socket, $false)
    $stream.ReadTimeout = 5000
    $stream.WriteTimeout = 5000
    $encoding = [Text.UTF8Encoding]::new($false)
    $reader = [IO.StreamReader]::new($stream, $encoding, $false, 4096, $true)
    $writer = [IO.StreamWriter]::new($stream, $encoding, 4096, $true)
    $writer.NewLine = "`n"
    $writer.AutoFlush = $true

    $phase = 'authentication'
    $null = Invoke-WaveRpc 'authenticate' $token '$control'
    $phase = 'pane creation'
    $reference = Invoke-WaveRpc 'createblock' $request.create
    if ($reference -notmatch '^block:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$') {
        throw 'Invalid Wave pane reference.'
    }
    $blockId = $reference.Substring(6)
    $focused = $true
    try { $null = Invoke-WaveRpc 'setblockfocus' $request.focus.blockid "tab:$($request.focus.tabid)" }
    catch { $focused = $false }
    @{ blockId = $blockId; focusRestored = $focused } | ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine("Automatic Wave layout failed during $phase.")
    if ($phase -eq 'pane creation') { exit 2 }
    exit 1
} finally {
    foreach ($resource in @($writer, $reader, $stream, $socket)) {
        if ($resource) { try { $resource.Dispose() } catch {} }
    }
}
