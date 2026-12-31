$global:ADB = "D:\Screen Copy\platform-tools\adb.exe"
$global:QABASE = "D:\hamzaWorspace\peerpod\07-demo\qa-2026-12-31"
function DumpUI {
  & $global:ADB shell uiautomator dump /sdcard/ui.xml | Out-Null
  & $global:ADB pull /sdcard/ui.xml "$env:TEMP\ui.xml" 2>$null | Out-Null
  [xml]$x = Get-Content "$env:TEMP\ui.xml" -Raw
  $nodes = @()
  foreach ($n in $x.SelectNodes('//node')) {
    $label = $n.text; if (-not $label) { $label = $n.'content-desc' }
    if ($label) {
      $b = $n.bounds -replace '[\[\]]',' ' -split '[, ]+' | Where-Object { $_ -ne '' }
      $cx = [int](([int]$b[0]+[int]$b[2])/2); $cy = [int](([int]$b[1]+[int]$b[3])/2)
      $nodes += [pscustomobject]@{Label=$label; X=$cx; Y=$cy; Bounds=$n.bounds; Click=$n.clickable; Class=$n.class}
    }
  }
  return $nodes
}
function ShowUI { DumpUI | Where-Object { $_.Y -gt 0 } | ForEach-Object { "$($_.Label)  @($($_.X),$($_.Y)) click=$($_.Click)" } }
function TapXY($x,$y,$wait=2) { & $global:ADB shell input tap $x $y; Start-Sleep $wait }
function TapText($label,$wait=3) {
  $nodes = DumpUI | Where-Object { $_.Y -gt 10 -and $_.Y -lt 1600 }
  $m = $nodes | Where-Object { $_.Label -eq $label } | Sort-Object Click -Descending | Select-Object -First 1
  if (-not $m) { $m = $nodes | Where-Object { $_.Label -like "*$label*" } | Sort-Object Click -Descending | Select-Object -First 1 }
  if (-not $m) { "NOT FOUND: $label"; ShowUI; return $false }
  "TAP '$($m.Label)' @($($m.X),$($m.Y))"
  TapXY $m.X $m.Y $wait
  return $true
}
function Shot($name) {
  & $global:ADB shell screencap -p /sdcard/shot.png
  & $global:ADB pull /sdcard/shot.png "$global:QABASE\screenshots\$name.png" 2>$null | Out-Null
  "SHOT $name.png"
}
function SwipeUp { & $global:ADB shell input swipe 360 1200 360 500 400; Start-Sleep 2 }
function SwipeDown { & $global:ADB shell input swipe 360 500 360 1200 400; Start-Sleep 2 }
function Back { & $global:ADB shell input keyevent 4; Start-Sleep 2 }
function TypeText($t) { $esc = $t -replace ' ','%s'; & $global:ADB shell input text $esc; Start-Sleep 1 }
function ClearField { 1..50 | ForEach-Object { & $global:ADB shell input keyevent 67 }; Start-Sleep 1 }
