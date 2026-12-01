param(
    [string]$SocketPath,
    [string]$ReadyFile,
    [string]$RecordFile,
    [int]$Connections = 1,
    [switch]$FailFocus,
    [switch]$DropCreateResponse
)
$ErrorActionPreference = 'Stop'
$listener = [Net.Sockets.Socket]::new([Net.Sockets.AddressFamily]::Unix, [Net.Sockets.SocketType]::Stream, [Net.Sockets.ProtocolType]::Unspecified)
$records = [Collections.Generic.List[object]]::new()
try {
    $listener.Bind([Net.Sockets.UnixDomainSocketEndPoint]::new($SocketPath))
    $listener.Listen(4)
    [IO.File]::WriteAllText($ReadyFile, 'ready')
    for ($i = 0; $i -lt $Connections; $i++) {
        $accept = $listener.AcceptAsync()
        if (-not $accept.Wait(15000)) { throw 'Fixture connection timed out.' }
        $client = $accept.Result
        $stream = [Net.Sockets.NetworkStream]::new($client, $true)
        $stream.ReadTimeout = 10000
        $encoding = [Text.UTF8Encoding]::new($false)
        $reader = [IO.StreamReader]::new($stream, $encoding, $false, 4096, $true)
        $writer = [IO.StreamWriter]::new($stream, $encoding, 4096, $true)
        $writer.NewLine = "`n"
        $writer.AutoFlush = $true
        try {
            while ($true) {
                $line = $reader.ReadLine()
                if ($null -eq $line) { break }
                $message = $line | ConvertFrom-Json
                $record = @{ command = $message.command; route = $message.route }
                if ($message.command -ne 'authenticate') { $record.data = $message.data }
                $records.Add($record)
                if ($DropCreateResponse -and $message.command -eq 'createblock') { break }
                $response = @{ resid = $message.reqid }
                switch ($message.command) {
                    'authenticate' { $response.data = @{ routeid = "proc:$([guid]::NewGuid())" } }
                    'createblock' { $response.data = "block:$([guid]::NewGuid())" }
                    'setblockfocus' { if ($FailFocus) { $response.error = 'Focus unavailable' } }
                    default { $response.error = 'Unexpected command' }
                }
                $writer.WriteLine(($response | ConvertTo-Json -Depth 20 -Compress))
                if ($message.command -eq 'setblockfocus') { break }
            }
        } finally {
            $writer.Dispose()
            $reader.Dispose()
            $stream.Dispose()
        }
    }
    [IO.File]::WriteAllText($RecordFile, (ConvertTo-Json -InputObject @($records.ToArray()) -Depth 20 -Compress))
} finally {
    $listener.Dispose()
}
