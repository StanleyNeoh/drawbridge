param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Destination
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression

$root = [IO.Path]::GetFullPath($Source).TrimEnd('\') + '\'
$files = [IO.Directory]::GetFiles($root, '*', [IO.SearchOption]::AllDirectories)
[Array]::Sort($files, [StringComparer]::Ordinal)
$entryTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)

$archiveFile = [IO.File]::Open($Destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try {
    $zip = [IO.Compression.ZipArchive]::new($archiveFile, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        foreach ($file in $files) {
            $name = $file.Substring($root.Length).Replace('\', '/')
            $entry = $zip.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = $entryTime
            $inputFile = [IO.File]::OpenRead($file)
            try {
                $entryStream = $entry.Open()
                try { $inputFile.CopyTo($entryStream) }
                finally { $entryStream.Dispose() }
            }
            finally { $inputFile.Dispose() }
        }
    }
    finally { $zip.Dispose() }
}
finally { $archiveFile.Dispose() }
