<# Synthesize one channel's NSIS sidebar artwork: square logo above the product name, transparent background. #>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$LogoPath,
    [Parameter(Mandatory = $true)][string]$OutDirectory
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-BrandBitmap([int]$width, [int]$height, [double]$scale, [bool]$dark, [int]$logoBox) {
    $bitmap = [Drawing.Bitmap]::new($width, $height, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
            $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
            $graphics.Clear([Drawing.Color]::Transparent)
            $logo = [Drawing.Image]::FromFile((Resolve-Path $LogoPath))
            try {
                $dest = [int](($width - $logoBox) / 2)
                $graphics.DrawImage($logo, $dest, [int](24 * $scale), $logoBox, $logoBox)
            } finally { $logo.Dispose() }
            $font = [Drawing.Font]::new('Segoe UI Semibold', [single](26 * $scale), [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
            try {
                $color = if ($dark) { [Drawing.Color]::FromArgb(245, 245, 247) } else { [Drawing.Color]::FromArgb(26, 26, 30) }
                $brush = [Drawing.SolidBrush]::new($color)
                try {
                    $size = $graphics.MeasureString($Name, $font)
                    $x = [single](($width - $size.Width) / 2)
                    $y = [single](24 * $scale + $logoBox + 14 * $scale)
                    $graphics.DrawString($Name, $font, $brush, $x, $y)
                } finally { $brush.Dispose() }
            } finally { $font.Dispose() }
        } finally { $graphics.Dispose() }
        return $bitmap
    } catch { $bitmap.Dispose(); throw }
}

New-Item -ItemType Directory -Force $OutDirectory | Out-Null
foreach ($entry in @(
    @{ File = 'brand.png'; Width = 600; Height = 196; Scale = 1.0; Dark = $false; Logo = 100 },
    @{ File = 'brand-2x.png'; Width = 1200; Height = 392; Scale = 2.0; Dark = $false; Logo = 200 },
    @{ File = 'brand-dark.png'; Width = 600; Height = 196; Scale = 1.0; Dark = $true; Logo = 100 },
    @{ File = 'brand-dark-2x.png'; Width = 1200; Height = 392; Scale = 2.0; Dark = $true; Logo = 200 }
)) {
    $bitmap = New-BrandBitmap $entry.Width $entry.Height $entry.Scale $entry.Dark $entry.Logo
    try { $bitmap.Save((Join-Path $OutDirectory $entry.File), [Drawing.Imaging.ImageFormat]::Png) }
    finally { $bitmap.Dispose() }
}
# The uninstaller sidebar is a narrow column: smaller logo, name wrapped by the width.
$column = [Drawing.Bitmap]::new(164, 314, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
try {
    $graphics = [Drawing.Graphics]::FromImage($column)
    try {
        $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $graphics.Clear([Drawing.Color]::Transparent)
        $logo = [Drawing.Image]::FromFile((Resolve-Path $LogoPath))
        try { $graphics.DrawImage($logo, 32, 24, 100, 100) } finally { $logo.Dispose() }
        $font = [Drawing.Font]::new('Segoe UI Semibold', 24, [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
        try {
            $brush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(26, 26, 30))
            try {
                $size = $graphics.MeasureString($Name, $font)
                $x = [single]((164 - $size.Width) / 2)
                $graphics.DrawString($Name, $font, $brush, $x, 142)
            } finally { $brush.Dispose() }
        } finally { $font.Dispose() }
    } finally { $graphics.Dispose() }
    $column.Save((Join-Path $OutDirectory 'uninstaller-sidebar.png'), [Drawing.Imaging.ImageFormat]::Png)
} finally { $column.Dispose() }
Write-Output "artwork written to $OutDirectory"
