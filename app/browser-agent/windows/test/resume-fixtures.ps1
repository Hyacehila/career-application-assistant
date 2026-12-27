# Optional integration coverage. Only invoked for --resume-import --office-samples.
param([Parameter(Mandatory=$true)][string]$Root)
$ErrorActionPreference='Stop'
$folder=(Resolve-Path -LiteralPath $Root).Path
$word=New-Object -ComObject Word.Application
if($word.Visible -or $word.Documents.Count -ne 0){throw 'An isolated Word instance is required.'}
try {
    $word.DisplayAlerts=0
    $doc=$word.Documents.Add()
    try {
        $doc.Content.Text=([IO.File]::ReadAllText((Join-Path $folder '测试简历.md'))).Replace("`n","`r")
        $doc.RemoveDocumentInformation(99)
        $base=Join-Path $folder '测试简历'
        $doc.SaveAs2($base+'.docx',16,$false,'',$false)
        $doc.ExportAsFixedFormat($base+'.pdf',17,$false,0,0,1,1,0,$false)
        $doc.SaveAs2($base+'.doc',0,$false,'',$false)
    }finally{$doc.Close(0)}
    Add-Type -AssemblyName System.Drawing
    $image=New-Object System.Drawing.Bitmap(1200,800)
    $graphics=[Drawing.Graphics]::FromImage($image)
    $font=New-Object System.Drawing.Font('Microsoft YaHei',42)
    $file=Join-Path $folder 'scanned.png'
    try {
        $graphics.Clear([Drawing.Color]::White)
        $graphics.DrawString('Resume 2026',$font,[Drawing.Brushes]::Black,65,80)
        $graphics.DrawString('Software Engineer',$font,[Drawing.Brushes]::Black,65,230)
        $graphics.DrawString('示例大学',$font,[Drawing.Brushes]::Black,65,380)
        $graphics.DrawString('软件工程',$font,[Drawing.Brushes]::Black,65,530)
        $image.Save($file,[Drawing.Imaging.ImageFormat]::Png)
    }finally{$font.Dispose();$graphics.Dispose();$image.Dispose()}
    $scan=$word.Documents.Add()
    try {
        $image=$scan.InlineShapes.AddPicture($file,$false,$true)
        $image.Width=410
        $image.Height=280
        $scan.RemoveDocumentInformation(99)
        $scan.ExportAsFixedFormat((Join-Path $folder '扫描件.pdf'),17,$false,0,0,1,1,0,$false)
    }finally{$scan.Close(0)}
}finally{if($word.Documents.Count -eq 0){$word.Quit(0)}}
