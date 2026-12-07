using ClosedXML.Excel;
using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace MiniPricing.Services;

public sealed class ExportService
{
    private static readonly string PdfFont = OperatingSystem.IsLinux() ? "DejaVu Sans" : "Arial";

    static ExportService()
    {
        QuestPDF.Settings.License = LicenseType.Community;
    }

    public async Task<byte[]> BuildPricingExcelAsync(AppDbContext db, Guid orgId)
    {
        var orgName = await db.Orgs.Where(o => o.Id == orgId).Select(o => o.Name).FirstOrDefaultAsync()
            ?? "Doanh nghiệp";

        var lists = await db.PriceLists
            .Where(l => l.OrgId == orgId)
            .OrderByDescending(l => l.Status == "Active")
            .ThenByDescending(l => l.EffectiveFrom)
            .ToListAsync();

        var items = await db.PriceItems
            .Where(i => i.OrgId == orgId)
            .OrderBy(i => i.PriceListId)
            .ThenBy(i => i.ItemCode)
            .ThenBy(i => i.Tier)
            .ToListAsync();

        var listById = lists.ToDictionary(l => l.Id);
        var defaultByListAndSku = items
            .Where(i => string.Equals(i.Tier, "Default", StringComparison.OrdinalIgnoreCase))
            .GroupBy(i => (i.PriceListId, i.ItemCode))
            .ToDictionary(g => g.Key, g => g.First().Price);

        using var wb = new XLWorkbook();

        // Sheet 1: Biểu giá niêm yết & Chi tiết đơn giá
        var wsList = wb.Worksheets.Add("BieuGiaNiemYet");
        string[] listHeaders =
        {
            "STT", "Mã bảng giá", "Tên bảng giá", "Trạng thái", "Hiệu lực từ",
            "Hiệu lực đến", "Mã hàng (SKU)", "Hạng / Kênh (Tier)", "Đơn giá (VND)", "Chênh lệch vs Niêm yết"
        };
        double[] listWidths = { 6, 16, 36, 14, 14, 14, 22, 18, 18, 22 };
        WriteHeaderRow(wsList, listHeaders, listWidths);

        var row = 2;
        for (var i = 0; i < items.Count; i++)
        {
            var it = items[i];
            if (!listById.TryGetValue(it.PriceListId, out var pl)) continue;
            defaultByListAndSku.TryGetValue((it.PriceListId, it.ItemCode), out var defPrice);
            var diffText = defPrice > 0 && !string.Equals(it.Tier, "Default", StringComparison.OrdinalIgnoreCase)
                ? $"{Math.Round((it.Price - defPrice) / defPrice * 100m, 1):+0.0;-0.0;0.0}%"
                : (string.Equals(it.Tier, "Default", StringComparison.OrdinalIgnoreCase) ? "Giá gốc" : "-");

            wsList.Cell(row, 1).Value = row - 1;
            wsList.Cell(row, 2).Value = pl.Code;
            wsList.Cell(row, 3).Value = pl.Name;
            wsList.Cell(row, 4).Value = FormatListStatus(pl.Status);
            wsList.Cell(row, 5).Value = pl.EffectiveFrom.ToString("yyyy-MM-dd");
            wsList.Cell(row, 6).Value = pl.EffectiveTo?.ToString("yyyy-MM-dd") ?? "Vô thời hạn";
            wsList.Cell(row, 7).Value = it.ItemCode;
            wsList.Cell(row, 8).Value = it.Tier;
            wsList.Cell(row, 9).Value = it.Price;
            wsList.Cell(row, 9).Style.NumberFormat.Format = "#,##0";
            wsList.Cell(row, 10).Value = diffText;
            StyleDataRow(wsList, row, listHeaders.Length, (row - 2) % 2 == 1);
            row++;
        }

        // Sheet 2: Chiết khấu bậc thang (Active ưu tiên, fallback mới nhất cho mỗi SKU)
        var wsTier = wb.Worksheets.Add("ChietKhauBacThang");
        string[] tierHeaders =
        {
            "STT", "Mã hàng (SKU)", "Bảng giá nguồn", "Niêm yết (Default)",
            "B2B MOQ 20", "B2B MOQ 50", "B2B MOQ 200", "Đại lý (Dealer)",
            "VIP / Showroom", "Giá sàn (Floor)", "CK tối đa vs Niêm yết"
        };
        double[] tierWidths = { 6, 22, 16, 18, 16, 16, 16, 18, 18, 18, 20 };
        WriteHeaderRow(wsTier, tierHeaders, tierWidths);

        var skuRows = BuildSkuMatrix(lists, items);
        row = 2;
        for (var i = 0; i < skuRows.Count; i++)
        {
            var s = skuRows[i];
            wsTier.Cell(row, 1).Value = i + 1;
            wsTier.Cell(row, 2).Value = s.ItemCode;
            wsTier.Cell(row, 3).Value = s.ListCode;
            SetMoneyOrDash(wsTier.Cell(row, 4), s.DefaultPrice);
            SetMoneyOrDash(wsTier.Cell(row, 5), s.Moq20Price);
            SetMoneyOrDash(wsTier.Cell(row, 6), s.Moq50Price);
            SetMoneyOrDash(wsTier.Cell(row, 7), s.Moq200Price);
            SetMoneyOrDash(wsTier.Cell(row, 8), s.DealerPrice);
            SetMoneyOrDash(wsTier.Cell(row, 9), s.VipOrShowroomPrice);
            SetMoneyOrDash(wsTier.Cell(row, 10), s.FloorPrice);
            wsTier.Cell(row, 11).Value = s.MaxDiscountText;
            StyleDataRow(wsTier, row, tierHeaders.Length, i % 2 == 1);
            row++;
        }

        // Sheet 3: Chính sách đại lý & phân hạng
        var wsPolicy = wb.Worksheets.Add("ChinhSachDaiLy");
        string[] policyHeaders =
        {
            "STT", "Hạng / Kênh giá", "Nhóm đối tác", "Số SKU cấu hình",
            "Đơn giá TB (VND)", "Chiết khấu TB vs Niêm yết", "Điều kiện & Quy tắc áp dụng"
        };
        double[] policyWidths = { 6, 18, 24, 16, 20, 22, 52 };
        WriteHeaderRow(wsPolicy, policyHeaders, policyWidths);

        var tierPolicies = BuildTierPolicies(items, defaultByListAndSku);
        row = 2;
        for (var i = 0; i < tierPolicies.Count; i++)
        {
            var tp = tierPolicies[i];
            wsPolicy.Cell(row, 1).Value = i + 1;
            wsPolicy.Cell(row, 2).Value = tp.Tier;
            wsPolicy.Cell(row, 3).Value = tp.GroupName;
            wsPolicy.Cell(row, 4).Value = tp.SkuCount;
            wsPolicy.Cell(row, 5).Value = tp.AvgPrice;
            wsPolicy.Cell(row, 5).Style.NumberFormat.Format = "#,##0";
            wsPolicy.Cell(row, 6).Value = tp.AvgDiscountText;
            wsPolicy.Cell(row, 7).Value = tp.RuleNote;
            StyleDataRow(wsPolicy, row, policyHeaders.Length, i % 2 == 1);
            row++;
        }

        wsPolicy.Cell(row, 2).Value = $"Đơn vị ban hành: {orgName}";
        wsPolicy.Cell(row, 7).Value = $"Xuất ngày {DateTime.Now:dd/MM/yyyy HH:mm}";
        StyleTotalRow(wsPolicy, row, policyHeaders.Length);

        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    public async Task<byte[]> BuildPricingPdfAsync(AppDbContext db, Guid orgId)
    {
        var orgName = await db.Orgs.Where(o => o.Id == orgId).Select(o => o.Name).FirstOrDefaultAsync()
            ?? "Doanh nghiệp";

        var lists = await db.PriceLists
            .Where(l => l.OrgId == orgId)
            .OrderByDescending(l => l.Status == "Active")
            .ThenByDescending(l => l.EffectiveFrom)
            .ToListAsync();

        var items = await db.PriceItems
            .Where(i => i.OrgId == orgId)
            .OrderBy(i => i.ItemCode)
            .ThenBy(i => i.Tier)
            .ToListAsync();

        var activeList = lists.FirstOrDefault(l => l.Status == "Active") ?? lists.FirstOrDefault();
        var defaultByListAndSku = items
            .Where(i => string.Equals(i.Tier, "Default", StringComparison.OrdinalIgnoreCase))
            .GroupBy(i => (i.PriceListId, i.ItemCode))
            .ToDictionary(g => g.Key, g => g.First().Price);

        var skuRows = BuildSkuMatrix(lists, items);
        var tierPolicies = BuildTierPolicies(items, defaultByListAndSku);
        var generatedAt = DateTime.Now;

        return Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(PageSizes.A4.Landscape());
                page.Margin(24);
                page.DefaultTextStyle(x => x.FontFamily(PdfFont).FontSize(8.5f).FontColor("#0f172a"));

                page.Header().Column(col =>
                {
                    col.Item().Row(r =>
                    {
                        r.RelativeItem().Column(c =>
                        {
                            c.Item().Text("BẢNG GIÁ BÁN & CHÍNH SÁCH CHIẾT KHẤU 2026")
                                .FontSize(14).Bold().FontColor("#0F766E");
                            c.Item().Text($"Đơn vị ban hành: {orgName}  |  Bảng giá hiệu lực chính: {(activeList != null ? $"{activeList.Code} — {activeList.Name}" : "Chưa kích hoạt")}")
                                .FontSize(9).FontColor("#475569");
                        });
                        r.ConstantItem(195).AlignRight().Column(c =>
                        {
                            c.Item().Text("Số văn bản: BG-2026/CSG").FontSize(8.5f).Bold().FontColor("#0F766E");
                            c.Item().Text($"Ngày phát hành: {generatedAt:dd/MM/yyyy HH:mm}").FontSize(8.5f).FontColor("#475569");
                        });
                    });
                    col.Item().PaddingTop(6).LineHorizontal(1.5f).LineColor("#0F766E");
                });

                page.Content().PaddingTop(10).Column(col =>
                {
                    // 1. Danh mục bảng giá
                    col.Item().PaddingBottom(4)
                        .Text($"1. Danh mục Bảng giá & Kỳ hiệu lực ({lists.Count} bảng giá)").FontSize(10).Bold().FontColor("#0F766E");

                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.ConstantColumn(28);
                            c.ConstantColumn(96);
                            c.RelativeColumn(2.2f);
                            c.ConstantColumn(82);
                            c.ConstantColumn(82);
                            c.ConstantColumn(60);
                            c.ConstantColumn(92);
                        });

                        table.Header(h =>
                        {
                            string[] cols = { "STT", "Mã bảng giá", "Tên chính sách giá", "Hiệu lực từ", "Hiệu lực đến", "Số SKU", "Trạng thái" };
                            foreach (var hdr in cols)
                            {
                                h.Cell().Background("#0F766E").PaddingVertical(5).PaddingHorizontal(4)
                                    .Text(hdr).FontSize(8).Bold().FontColor("#FFFFFF");
                            }
                        });

                        for (var i = 0; i < lists.Count; i++)
                        {
                            var pl = lists[i];
                            var count = items.Count(x => x.PriceListId == pl.Id);
                            var bg = i % 2 == 1 ? "#F8FAFC" : "#FFFFFF";
                            CellText(table, (i + 1).ToString(), bg);
                            CellText(table, pl.Code, bg, bold: true);
                            CellText(table, pl.Name, bg);
                            CellText(table, pl.EffectiveFrom.ToString("dd/MM/yyyy"), bg);
                            CellText(table, pl.EffectiveTo?.ToString("dd/MM/yyyy") ?? "Vô thời hạn", bg);
                            CellText(table, count.ToString(), bg);
                            CellText(table, FormatListStatus(pl.Status), bg, bold: pl.Status == "Active");
                        }
                    });

                    // 2. Biểu giá niêm yết & Chiết khấu bậc thang
                    col.Item().PaddingTop(12).PaddingBottom(4)
                        .Text($"2. Biểu giá Niêm yết & Chiết khấu Bậc thang theo SKU ({skuRows.Count} mã hàng)").FontSize(10).Bold().FontColor("#0F766E");

                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.ConstantColumn(26);
                            c.RelativeColumn(1.4f);
                            c.ConstantColumn(78);
                            c.ConstantColumn(82);
                            c.ConstantColumn(76);
                            c.ConstantColumn(76);
                            c.ConstantColumn(76);
                            c.ConstantColumn(82);
                            c.ConstantColumn(82);
                            c.ConstantColumn(78);
                        });

                        table.Header(h =>
                        {
                            string[] cols = { "STT", "Mã hàng (SKU)", "Bảng giá", "Niêm yết", "MOQ 20", "MOQ 50", "MOQ 200", "Đại lý (Dealer)", "VIP / Showroom", "Giá sàn" };
                            for (var i = 0; i < cols.Length; i++)
                            {
                                var txt = h.Cell().Background("#0F766E").PaddingVertical(5).PaddingHorizontal(4)
                                    .Text(cols[i]).FontSize(7.5f).Bold().FontColor("#FFFFFF");
                                if (i >= 3) txt.AlignRight();
                            }
                        });

                        for (var i = 0; i < skuRows.Count; i++)
                        {
                            var s = skuRows[i];
                            var bg = i % 2 == 1 ? "#F8FAFC" : "#FFFFFF";
                            CellText(table, (i + 1).ToString(), bg);
                            CellText(table, s.ItemCode, bg, bold: true);
                            CellText(table, s.ListCode, bg);
                            CellText(table, FormatMoneyCell(s.DefaultPrice), bg, alignRight: true, bold: true);
                            CellText(table, FormatMoneyCell(s.Moq20Price), bg, alignRight: true);
                            CellText(table, FormatMoneyCell(s.Moq50Price), bg, alignRight: true);
                            CellText(table, FormatMoneyCell(s.Moq200Price), bg, alignRight: true);
                            CellText(table, FormatMoneyCell(s.DealerPrice), bg, alignRight: true);
                            CellText(table, FormatMoneyCell(s.VipOrShowroomPrice), bg, alignRight: true);
                            CellText(table, FormatMoneyCell(s.FloorPrice), bg, alignRight: true);
                        }
                    });

                    // 3. Chính sách đại lý & phân hạng
                    col.Item().PaddingTop(12).PaddingBottom(4)
                        .Text("3. Chính sách Đại lý & Quy tắc Phân hạng Giá").FontSize(10).Bold().FontColor("#0F766E");

                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.ConstantColumn(26);
                            c.ConstantColumn(98);
                            c.ConstantColumn(122);
                            c.ConstantColumn(58);
                            c.ConstantColumn(96);
                            c.ConstantColumn(86);
                            c.RelativeColumn();
                        });

                        table.Header(h =>
                        {
                            string[] cols = { "STT", "Hạng / Kênh", "Nhóm đối tác", "Số dòng", "Đơn giá TB", "CK TB vs NY", "Điều kiện & Quy tắc áp dụng" };
                            for (var i = 0; i < cols.Length; i++)
                            {
                                var txt = h.Cell().Background("#0F766E").PaddingVertical(5).PaddingHorizontal(4)
                                    .Text(cols[i]).FontSize(7.5f).Bold().FontColor("#FFFFFF");
                                if (i is 3 or 4) txt.AlignRight();
                            }
                        });

                        for (var i = 0; i < tierPolicies.Count; i++)
                        {
                            var tp = tierPolicies[i];
                            var bg = i % 2 == 1 ? "#F8FAFC" : "#FFFFFF";
                            CellText(table, (i + 1).ToString(), bg);
                            CellText(table, tp.Tier, bg, bold: true);
                            CellText(table, tp.GroupName, bg);
                            CellText(table, tp.SkuCount.ToString(), bg, alignRight: true);
                            CellText(table, $"{tp.AvgPrice:N0} đ", bg, alignRight: true);
                            CellText(table, tp.AvgDiscountText, bg);
                            CellText(table, tp.RuleNote, bg);
                        }
                    });

                    // 4. Khung ký duyệt chính thức
                    col.Item().PaddingTop(16).EnsureSpace(115).Column(sign =>
                    {
                        sign.Item().PaddingBottom(6)
                            .Text("4. KHUNG KÝ DUYỆT & BAN HÀNH CHÍNH THỨC").FontSize(9.5f).Bold().FontColor("#0F766E");

                        sign.Item().Row(r =>
                        {
                            SignatureBox(r.RelativeItem(), "NGƯỜI LẬP BIỂU", "Phòng Kinh doanh / MasterData", "Ngày: ..../..../2026");
                            r.ConstantItem(12);
                            SignatureBox(r.RelativeItem(), "TRƯỞNG PHÒNG KINH DOANH", "Kiểm tra & Xác nhận chính sách", "Ngày: ..../..../2026");
                            r.ConstantItem(12);
                            SignatureBox(r.RelativeItem(), "GIÁM ĐỐC PHÊ DUYỆT", "Ký duyệt & Đóng dấu ban hành", "Ngày: ..../..../2026");
                        });
                    });
                });

                page.Footer().PaddingTop(6).Row(r =>
                {
                    r.RelativeItem().Text("MiniPricing · Biểu giá & Chính sách chiết khấu chính thức 2026").FontSize(8).FontColor("#64748B");
                    r.ConstantItem(140).AlignRight().Text(x =>
                    {
                        x.Span("Trang ").FontSize(8).FontColor("#64748B");
                        x.CurrentPageNumber().FontSize(8).FontColor("#64748B");
                        x.Span(" / ").FontSize(8).FontColor("#64748B");
                        x.TotalPages().FontSize(8).FontColor("#64748B");
                    });
                });
            });
        }).GeneratePdf();
    }

    private sealed record SkuMatrixRow(
        string ItemCode,
        string ListCode,
        decimal? DefaultPrice,
        decimal? Moq20Price,
        decimal? Moq50Price,
        decimal? Moq200Price,
        decimal? DealerPrice,
        decimal? VipOrShowroomPrice,
        decimal? FloorPrice,
        string MaxDiscountText);

    private sealed record TierPolicyRow(
        string Tier,
        string GroupName,
        int SkuCount,
        decimal AvgPrice,
        string AvgDiscountText,
        string RuleNote);

    private static List<SkuMatrixRow> BuildSkuMatrix(List<PriceList> lists, List<PriceItem> items)
    {
        var listOrder = lists.Select((l, idx) => (l.Id, idx, l.Code)).ToDictionary(x => x.Id);
        var bySku = items
            .GroupBy(i => i.ItemCode, StringComparer.OrdinalIgnoreCase)
            .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase);

        var result = new List<SkuMatrixRow>();
        foreach (var g in bySku)
        {
            // Chọn bảng giá ưu tiên nhất cho SKU này (Active trước, rồi mới nhất)
            var primaryListId = g
                .OrderBy(x => listOrder.TryGetValue(x.PriceListId, out var lo) ? lo.idx : int.MaxValue)
                .First().PriceListId;
            var listCode = listOrder.TryGetValue(primaryListId, out var info) ? info.Code : "-";
            var skuItems = g.Where(x => x.PriceListId == primaryListId).ToList();

            decimal? FindTier(params string[] tiers) =>
                skuItems.FirstOrDefault(x => tiers.Any(t => string.Equals(x.Tier, t, StringComparison.OrdinalIgnoreCase)))?.Price;

            var def = FindTier("Default", "Retail-Shopee", "Retail-TikTok");
            var moq20 = FindTier("B2B-MOQ20");
            var moq50 = FindTier("B2B-MOQ50");
            var moq200 = FindTier("B2B-MOQ200");
            var dealer = FindTier("Dealer");
            var vip = FindTier("VIP", "Showroom-VIP");
            var floor = FindTier("Floor-Guardrail");

            var candidates = new[] { moq20, moq50, moq200, dealer, vip }
                .Where(p => p.HasValue && p.Value > 0)
                .Select(p => p!.Value)
                .ToList();

            var maxCk = "-";
            if (def.HasValue && def.Value > 0 && candidates.Count > 0)
            {
                var lowest = candidates.Min();
                var pct = Math.Round((def.Value - lowest) / def.Value * 100m, 1);
                if (pct > 0) maxCk = $"-{pct:0.0}%";
            }

            result.Add(new SkuMatrixRow(g.Key, listCode, def, moq20, moq50, moq200, dealer, vip, floor, maxCk));
        }
        return result;
    }

    private static List<TierPolicyRow> BuildTierPolicies(
        List<PriceItem> items,
        Dictionary<(long PriceListId, string ItemCode), decimal> defaultByListAndSku)
    {
        return items
            .GroupBy(i => i.Tier, StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(g => g.Count())
            .Select(g =>
            {
                var tier = g.First().Tier;
                var avgPrice = Math.Round(g.Average(x => x.Price), 0);
                var discounts = new List<decimal>();
                foreach (var it in g)
                {
                    if (defaultByListAndSku.TryGetValue((it.PriceListId, it.ItemCode), out var def) && def > 0)
                    {
                        discounts.Add((def - it.Price) / def * 100m);
                    }
                }

                var ckText = string.Equals(tier, "Default", StringComparison.OrdinalIgnoreCase)
                    ? "0.0% (Giá chuẩn)"
                    : discounts.Count > 0
                        ? $"{Math.Round(discounts.Average(), 1):0.0}%"
                        : "Theo thỏa thuận";

                var (groupName, ruleNote) = DescribeTier(tier);
                return new TierPolicyRow(tier, groupName, g.Count(), avgPrice, ckText, ruleNote);
            })
            .ToList();
    }

    private static (string GroupName, string RuleNote) DescribeTier(string tier) => tier switch
    {
        "Default" => ("Khách lẻ / Niêm yết", "Giá bán lẻ niêm yết chuẩn; làm giá fallback khi hạng khác chưa cấu hình."),
        "Dealer" => ("Đại lý ủy quyền", "Áp dụng cho đại lý cấp 1 ký hợp đồng phân phối và đạt doanh số quý."),
        "VIP" => ("Đối tác chiến lược", "Khách hàng VIP / mua lô lớn theo hợp đồng khung năm."),
        "Showroom-VIP" => ("Showroom đối tác", "Giá trưng bày & bán tại hệ thống Showroom liên kết."),
        "B2B-MOQ20" => ("B2B Bậc 1 (SL >= 20)", "Chiết khấu đơn hàng doanh nghiệp từ 20 đến 49 sản phẩm."),
        "B2B-MOQ50" => ("B2B Bậc 2 (SL >= 50)", "Chiết khấu đơn hàng doanh nghiệp từ 50 đến 199 sản phẩm."),
        "B2B-MOQ200" => ("B2B Bậc 3 (SL >= 200)", "Chiết khấu sỉ khối lượng lớn từ 200 sản phẩm trở lên."),
        "Retail-TikTok" => ("Sàn TMĐT TikTok", "Giá bán chiến dịch đồng bộ gian hàng chính hãng TikTok Shop."),
        "Retail-Shopee" => ("Sàn TMĐT Shopee", "Giá bán chiến dịch đồng bộ Shopee Mall."),
        "Floor-Guardrail" => ("Ngưỡng sàn (Guardrail)", "Giá sàn tối thiểu bảo vệ biên lợi nhuận; không bán thấp hơn khi chưa duyệt."),
        _ => ("Phân hạng mở rộng", "Áp dụng theo bảng giá đang hiệu lực và điều kiện từng chiến dịch.")
    };

    private static void WriteHeaderRow(IXLWorksheet ws, string[] headers, double[] widths)
    {
        for (var c = 0; c < headers.Length; c++)
        {
            var cell = ws.Cell(1, c + 1);
            cell.Value = headers[c];
            cell.Style.Fill.BackgroundColor = XLColor.FromHtml("#0F766E");
            cell.Style.Font.FontColor = XLColor.White;
            cell.Style.Font.Bold = true;
            cell.Style.Alignment.Vertical = XLAlignmentVerticalValues.Center;
            cell.Style.Border.OutsideBorder = XLBorderStyleValues.Thin;
            cell.Style.Border.OutsideBorderColor = XLColor.FromHtml("#0D9488");
            ws.Column(c + 1).Width = widths[c];
        }
        ws.Row(1).Height = 24;
        ws.SheetView.FreezeRows(1);
    }

    private static void StyleDataRow(IXLWorksheet ws, int row, int colCount, bool striped)
    {
        for (var c = 1; c <= colCount; c++)
        {
            var cell = ws.Cell(row, c);
            if (striped) cell.Style.Fill.BackgroundColor = XLColor.FromHtml("#F8FAFC");
            cell.Style.Border.BottomBorder = XLBorderStyleValues.Thin;
            cell.Style.Border.BottomBorderColor = XLColor.FromHtml("#E2E8F0");
            cell.Style.Alignment.Vertical = XLAlignmentVerticalValues.Center;
        }
    }

    private static void StyleTotalRow(IXLWorksheet ws, int row, int colCount)
    {
        for (var c = 1; c <= colCount; c++)
        {
            var cell = ws.Cell(row, c);
            cell.Style.Fill.BackgroundColor = XLColor.FromHtml("#CCFBF1");
            cell.Style.Font.Bold = true;
            cell.Style.Border.TopBorder = XLBorderStyleValues.Medium;
            cell.Style.Border.TopBorderColor = XLColor.FromHtml("#0F766E");
        }
    }

    private static void SetMoneyOrDash(IXLCell cell, decimal? value)
    {
        if (value.HasValue)
        {
            cell.Value = value.Value;
            cell.Style.NumberFormat.Format = "#,##0";
        }
        else
        {
            cell.Value = "-";
        }
    }

    private static string FormatMoneyCell(decimal? value) =>
        value.HasValue ? $"{value.Value:N0}" : "—";

    private static string FormatListStatus(string? status) => status switch
    {
        "Active" => "Đang hiệu lực",
        "Draft" => "Bản nháp",
        "Scheduled" => "Lên lịch",
        "Expired" => "Hết hiệu lực",
        _ => status ?? "-"
    };

    private static void CellText(TableDescriptor table, string text, string bg, bool alignRight = false, bool bold = false)
    {
        var cell = table.Cell().Background(bg).BorderBottom(0.5f).BorderColor("#E2E8F0")
            .PaddingVertical(4).PaddingHorizontal(4);
        var t = cell.Text(text).FontSize(7.8f);
        if (alignRight) t.AlignRight();
        if (bold) t.Bold();
    }

    private static void SignatureBox(IContainer container, string role, string subtitle, string dateLine)
    {
        container.Border(1).BorderColor("#CBD5E1").Background("#FAFAFA").Padding(10).Column(c =>
        {
            c.Item().AlignCenter().Text(role).FontSize(8.5f).Bold().FontColor("#0F766E");
            c.Item().AlignCenter().Text(subtitle).FontSize(7.5f).Italic().FontColor("#64748B");
            c.Item().PaddingTop(36).AlignCenter().Text("........................................").FontSize(8).FontColor("#94A3B8");
            c.Item().PaddingTop(3).AlignCenter().Text(dateLine).FontSize(7.5f).FontColor("#64748B");
        });
    }
}
