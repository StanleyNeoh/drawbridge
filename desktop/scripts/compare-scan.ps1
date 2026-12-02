param([string]$PdfPath = "$PSScriptRoot/../fixtures/windows/forest/papers/mixed-scan.pdf")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq "AsTask" -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
} | Select-Object -First 1
function Await-Result($Operation, $ResultType) {
  $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  $task.Wait()
  return $task.Result
}
$fileType = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$file = Await-Result ($fileType::GetFileFromPathAsync((Resolve-Path -LiteralPath $PdfPath).Path)) $fileType
$pdfType = [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$pdf = Await-Result ($pdfType::LoadFromFileAsync($file)) $pdfType
$page = $pdf.GetPage(1)
$stream = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]::new()
$options = [Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime]::new()
$options.DestinationWidth = 1224
try {
  $actionTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncAction"
  } | Select-Object -First 1
  $actionTask.Invoke($null, @($page.RenderToStreamAsync($stream, $options))).Wait()
  $stream.Seek(0)
  $decoderType = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $decoder = Await-Result ($decoderType::CreateAsync($stream)) $decoderType
  $bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync()) $bitmapType
  try {
    $ocrType = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $language = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]::new("en-US")
    $ocr = $ocrType::TryCreateFromLanguage($language)
    if (-not $ocr) { throw "Install Windows English OCR to run this comparison." }
    $result = Await-Result ($ocr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime])
    $result.Lines | ForEach-Object { $_.Text }
  } finally { $bitmap.Dispose() }
} finally { $stream.Dispose(); $page.Dispose() }
