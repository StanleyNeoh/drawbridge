$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$decoderType = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$engineType = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$resultType = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
    $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1
function Wait-WinRt($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    return $task.GetAwaiter().GetResult()
}

$engine = $engineType::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
    [Console]::Error.WriteLine('OCR_LANGUAGE_MISSING')
    exit 2
}
$png = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$memory = [System.IO.MemoryStream]::new($png)
$stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
try {
    $decoder = Wait-WinRt ($decoderType::CreateAsync($stream)) $decoderType
    $bitmap = Wait-WinRt ($decoder.GetSoftwareBitmapAsync(
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) $bitmapType
    try {
        $result = Wait-WinRt ($engine.RecognizeAsync($bitmap)) $resultType
        $lines = @(foreach ($line in $result.Lines) {
            $words = @(foreach ($word in $line.Words) {
                $box = $word.BoundingRect
                [ordered]@{ text = $word.Text; x = $box.X; y = $box.Y; w = $box.Width; h = $box.Height }
            })
            if ($words.Count) { [ordered]@{ words = $words } }
        })
        [ordered]@{
            language = $engine.RecognizerLanguage.LanguageTag
            width = $bitmap.PixelWidth
            height = $bitmap.PixelHeight
            angle = [double]$result.TextAngle
            lines = $lines
        } | ConvertTo-Json -Depth 6 -Compress
    } finally { $bitmap.Dispose() }
} finally { $stream.Dispose(); $memory.Dispose() }
