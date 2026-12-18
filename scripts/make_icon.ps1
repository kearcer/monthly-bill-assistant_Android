param([string]$Out = "$PSScriptRoot\..\res\mipmap-xxxhdpi\ic_launcher.png")
Add-Type -AssemblyName System.Drawing
$size = 192
$bmp = New-Object System.Drawing.Bitmap $size, $size
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
$g.Clear([System.Drawing.Color]::Transparent)
# 圆角方形渐变背景（与小程序主题色一致：蓝 -> 绿）
$r = 44
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$path.AddArc(0, 0, 2*$r, 2*$r, 180, 90); $path.AddArc($size-2*$r, 0, 2*$r, 2*$r, 270, 90)
$path.AddArc($size-2*$r, $size-2*$r, 2*$r, 2*$r, 0, 90); $path.AddArc(0, $size-2*$r, 2*$r, 2*$r, 90, 90); $path.CloseFigure()
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush ((New-Object System.Drawing.Point 0,0), (New-Object System.Drawing.Point $size,$size), ([System.Drawing.Color]::FromArgb(255,22,119,255)), ([System.Drawing.Color]::FromArgb(255,32,199,133)))
$g.FillPath($brush, $path)
# 白色“账单”卡片
$white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(245,255,255,255))
$cp = New-Object System.Drawing.Drawing2D.GraphicsPath
$cx=48; $cy=38; $cw=96; $ch=118; $cr=14
$cp.AddArc($cx,$cy,2*$cr,2*$cr,180,90); $cp.AddArc($cx+$cw-2*$cr,$cy,2*$cr,2*$cr,270,90); $cp.AddArc($cx+$cw-2*$cr,$cy+$ch-2*$cr,2*$cr,2*$cr,0,90); $cp.AddArc($cx,$cy+$ch-2*$cr,2*$cr,2*$cr,90,90); $cp.CloseFigure()
$g.FillPath($white, $cp)
$font = New-Object System.Drawing.Font('Microsoft YaHei', 50, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$sf = New-Object System.Drawing.StringFormat; $sf.Alignment='Center'; $sf.LineAlignment='Center'
$blue = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255,22,119,255))
$g.DrawString([string][char]0xFFE5, $font, $blue, (New-Object System.Drawing.RectangleF $cx, ($cy+6), $cw, 62), $sf)
$line = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255,190,210,240)), 6
$line.StartCap='Round'; $line.EndCap='Round'
$g.DrawLine($line, 66, 106, 126, 106); $g.DrawLine($line, 66, 126, 112, 126)
$g.Dispose()
New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
Write-Host "icon -> $Out"
