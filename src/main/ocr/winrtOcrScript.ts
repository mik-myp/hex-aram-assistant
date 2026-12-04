export const WINRT_OCR_DAEMON_SCRIPT = `
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]

  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
  })[0]

  function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }

  $engine = $null
  foreach ($tag in @("zh-Hans-CN", "zh-Hans", "zh-Hant-TW", "zh-Hant-HK")) {
    if ($null -eq $engine) {
      $cand = New-Object Windows.Globalization.Language($tag)
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($cand)
    }
  }
  if ($null -eq $engine) {
    $avail = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object { $_.LanguageTag -like 'zh*' } | Select-Object -First 1
    if ($null -ne $avail) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($avail)
    }
  }
  if ($null -eq $engine) {
    $prof = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -ne $prof -and $prof.RecognizerLanguage.LanguageTag -like 'zh*') {
      $engine = $prof
    }
  }
  if ($null -eq $engine) {
    [Console]::Out.WriteLine("UNSUPPORTED")
    [Console]::Out.Flush()
    exit 0
  }

  while ($true) {
    $imgPath = [Console]::In.ReadLine()
    if ($null -eq $imgPath) { break }
    $imgPath = $imgPath.Trim()
    if ($imgPath -eq "__QUIT__") { break }
    if ([string]::IsNullOrEmpty($imgPath)) { continue }

    $stage = 'file'
    $stream = $null
    $bitmap = $null
    $decoder = $null
    $file = $null
    $response = 'ERROR'
    try {
      $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
      $stage = 'stream'
      $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
      $stage = 'decoder'
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $stage = 'bitmap'
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $stage = 'recognize'
      $res = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

      $outWords = @()
      foreach ($line in $res.Lines) {
        foreach ($w in $line.Words) {
          $r = $w.BoundingRect
          $outWords += @{
            t = $w.Text
            x0 = [int]$r.X
            x1 = [int]($r.X + $r.Width)
            y0 = [int]$r.Y
            y1 = [int]($r.Y + $r.Height)
          }
        }
      }
      $payload = @{
        ok = $true
        text = $res.Text
        words = $outWords
      }
      $response = $payload | ConvertTo-Json -Compress -Depth 4
    } catch {
      $response = "ERROR:$($stage):$($_.Exception.GetBaseException().HResult)"
    } finally {
      foreach ($resource in @($bitmap, $stream)) {
        if ($null -ne $resource) {
          try { $resource.Dispose() }
          catch { $response = "ERROR:cleanup:$($_.Exception.GetBaseException().HResult)" }
        }
      }
      $resource = $null
      $bitmap = $null
      $decoder = $null
      $stream = $null
      $file = $null
    }
    # JS removes this frame's private directory after receiving the response.
    # Close all image resources before acknowledging the frame.
    [Console]::Out.WriteLine($response)
    [Console]::Out.Flush()
  }
} catch {
  [Console]::Out.WriteLine("ERROR:initialization")
  [Console]::Out.Flush()
}
`
