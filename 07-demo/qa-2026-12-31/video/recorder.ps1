$base = "D:\hamzaWorspace\peerpod\07-demo\qa-2026-12-31"
$scrcpy = "D:\Screen Copy\scrcpy-win64-v3.3.4\scrcpy-win64-v3.3.4\scrcpy.exe"
$i = 1
while (-not (Test-Path "$base\video\STOP")) {
  $f = "$base\video\segment-{0:D2}.mp4" -f $i
  & $scrcpy --record="$f" --no-window --no-audio --max-size=720 --time-limit=240 >> "$base\video\recorder.log" 2>&1
  $i++
  if ($i -gt 20) { break }
}
"recorder loop ended" >> "$base\video\recorder.log"

