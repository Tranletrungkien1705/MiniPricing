using VinaCore.Core.Pdf;
using Xunit;

namespace MiniPricing.Tests;

public sealed class WideTablePdfTests
{
    [Theory]
    [InlineData(24)]
    [InlineData(50)]
    public void Bang_nhieu_cot_van_xuat_duoc_pdf(int columns)
    {
        var headers = Enumerable.Range(1, columns).Select(i => i == 1 ? "1" : new string('a', 60)).ToList();
        var bytes = VinaPdfWriter.Generate(new VinaPdfDocumentRequest { Title = "Bảng rộng", Landscape = true, Columns = headers.Select(h => new VinaPdfColumn(h, 1.0, false)).ToList(), Rows = [headers] });
        Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(bytes, 0, 4));
    }
}
