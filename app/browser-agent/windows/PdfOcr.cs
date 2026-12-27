using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Windows.Data.Pdf;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;
using Windows.Storage.Streams;

// Optional, on-device fallback for image-only PDF pages. All paths originate
// in the WebView file picker. No bitmap is written to disk or sent to a model.
internal static class PdfOcr {
    internal static async Task<string[]> Read(string file, int[] pages, CancellationToken stop) {
        if (!String.Equals(Path.GetExtension(file), ".pdf", StringComparison.OrdinalIgnoreCase) ||
            pages.Length > 40 || new FileInfo(file).Length > 16 * 1024 * 1024)
            throw new InvalidDataException("请选择 16 MB 以内、最多 40 页的 PDF 简历。");
        var engine = OcrEngine.TryCreateFromUserProfileLanguages();
        if (engine == null)
            throw new InvalidDataException("本机未安装适用的文字识别语言，请改用含文字的简历。");
        var source = await StorageFile.GetFileFromPathAsync(file).AsTask(stop);
        var document = await PdfDocument.LoadFromFileAsync(source).AsTask(stop);
        var result = new string[pages.Length];
        for (var i = 0; i < pages.Length; i++) {
            stop.ThrowIfCancellationRequested();
            using (var page = document.GetPage(Convert.ToUInt32(pages[i])))
            using (var image = new InMemoryRandomAccessStream()) {
                var scale = Math.Min(2400, OcrEngine.MaxImageDimension) / Math.Max(page.Size.Width, page.Size.Height);
                var options = new PdfPageRenderOptions {
                    DestinationWidth = Math.Max(1u, (uint)(page.Size.Width * scale)),
                    DestinationHeight = Math.Max(1u, (uint)(page.Size.Height * scale))
                };
                await page.RenderToStreamAsync(image, options).AsTask(stop);
                image.Seek(0);
                var decoder = await BitmapDecoder.CreateAsync(image).AsTask(stop);
                using (var bitmap = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied).AsTask(stop)) {
                    var recognized = await engine.RecognizeAsync(bitmap).AsTask(stop);
                    var text = new StringBuilder();
                    foreach (var line in recognized.Lines)
                        text.AppendLine(Regex.Replace(line.Text, @"(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])", ""));
                    result[i] = text.ToString();
                }
            }
        }
        return result;
    }
}
