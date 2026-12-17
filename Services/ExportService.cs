using ClosedXML.Excel;
using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;
using PdfSharpCore;
using PdfSharpCore.Drawing;
using PdfSharpCore.Fonts;
using PdfSharpCore.Pdf;

namespace MiniPricing.Services;

public sealed class ExportService
{
    private const string FontFamilyName = "MiniPricingSans";
    private static readonly object _fontLock = new();
    private static bool _fontResolved;

    public static void EnsureFontResolver()
    {
        if (_fontResolved) return;
        lock (_fontLock)
        {
            if (_fontResolved) return;
            try
            {
                GlobalFontSettings.FontResolver = new SystemTrueTypeFontResolver();
            }
            catch (InvalidOperationException ex)
            {
                // Font resolver already locked by host/VinaCore.Core
                Console.Error.WriteLine($"[MiniPricing] ExportService.EnsureFontResolver: {ex.Message}");
            }
            _fontResolved = true;
        }
    }

    public async Task<byte[]> BuildPricingExcelAsync(AppDbContext db, Guid orgId, string? scope = null)
    {
        var orgName = await db.Orgs.Where(o => o.Id == orgId).Select(o => o.Name).FirstOrDefaultAsync()
            ?? "Doanh nghiệp";

        var lists = await db.PriceLists.AsNoTracking()
            .Where(l => l.OrgId == orgId)
            .OrderByDescending(l => l.Status == "Active")
            .ThenByDescending(l => l.EffectiveFrom)
            .ToListAsync();

        var items = await db.PriceItems.AsNoTracking()
            .Where(i => i.OrgId == orgId && i.Tier != "Floor-Guardrail")
            .OrderBy(i => i.PriceListId)
            .ThenBy(i => i.ItemCode)
            .ThenBy(i => i.Tier)
            .ToListAsync();

        var costs = await db.ProductCosts.AsNoTracking().Where(c => c.OrgId == orgId).OrderBy(c => c.ItemCode).ToListAsync();
        var channels = await db.SalesChannelFees.AsNoTracking().Where(c => c.OrgId == orgId).OrderBy(c => c.ChannelCode).ToListAsync();
        var competitors = await db.CompetitorPrices.AsNoTracking().Where(c => c.OrgId == orgId).OrderByDescending(c => c.CapturedAt).ToListAsync();
        var audits = await db.PriceAuditLogs.AsNoTracking().Where(a => a.OrgId == orgId).OrderByDescending(a => a.CreatedAt).Take(200).ToListAsync();
        var guardrails = await db.MarginGuardrails.AsNoTracking().Where(g => g.OrgId == orgId).OrderBy(g => g.RuleCode).ToListAsync();
        var tiers = await db.CustomerTiers.AsNoTracking().Where(t => t.OrgId == orgId).OrderByDescending(t => t.Priority).ToListAsync();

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
            "STT", "Mã bảng giá", "Tên bảng giá", "Trạng thái", "Kênh", "Hiệu lực từ",
            "Hiệu lực đến", "Mã hàng (SKU)", "Hạng (Tier)", "MOQ", "Đơn giá (VND)", "Biên ròng (%)", "Guardrail"
        };
        double[] listWidths = { 6, 16, 34, 15, 12, 13, 13, 20, 16, 8, 17, 13, 14 };
        WriteHeaderRow(wsList, listHeaders, listWidths);

        var row = 2;
        foreach (var it in items)
        {
            if (!listById.TryGetValue(it.PriceListId, out var pl)) continue;
            wsList.Cell(row, 1).Value = row - 1;
            wsList.Cell(row, 2).Value = pl.Code;
            wsList.Cell(row, 3).Value = pl.Name;
            wsList.Cell(row, 4).Value = FormatListStatus(pl.Status);
            wsList.Cell(row, 5).Value = pl.ChannelCode ?? "Omni";
            wsList.Cell(row, 6).Value = pl.EffectiveFrom.ToString("yyyy-MM-dd");
            wsList.Cell(row, 7).Value = pl.EffectiveTo?.ToString("yyyy-MM-dd") ?? "Vô thời hạn";
            wsList.Cell(row, 8).Value = it.ItemCode;
            wsList.Cell(row, 9).Value = it.Tier;
            wsList.Cell(row, 10).Value = it.MinQty;
            wsList.Cell(row, 11).Value = it.Price;
            wsList.Cell(row, 11).Style.NumberFormat.Format = "#,##0";
            wsList.Cell(row, 12).Value = it.NetMarginPct.HasValue ? $"{it.NetMarginPct.Value:0.0}%" : "-";
            wsList.Cell(row, 13).Value = it.GuardrailStatus;
            StyleDataRow(wsList, row, listHeaders.Length, (row - 2) % 2 == 1);
            row++;
        }

        // Sheet 2: Chiết khấu bậc thang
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

        var tierPolicies = BuildTierPolicies(items, defaultByListAndSku, tiers);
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

        // Sheet 4: Danh mục SKU & Giá vốn Landed Cost
        var wsCost = wb.Worksheets.Add("GiaVonSKU");
        string[] costHeaders = { "STT", "SKU", "Tên hàng hóa", "Ngành hàng", "Thương hiệu", "ĐVT", "Giá vốn gốc", "Cước VC", "Thuế NK %", "Landed Cost", "VAT %", "Tồn kho (ngày)" };
        double[] costWidths = { 6, 20, 36, 12, 14, 9, 16, 13, 10, 16, 8, 13 };
        WriteHeaderRow(wsCost, costHeaders, costWidths);
        for (var i = 0; i < costs.Count; i++)
        {
            var c = costs[i];
            var r = i + 2;
            wsCost.Cell(r, 1).Value = i + 1;
            wsCost.Cell(r, 2).Value = c.ItemCode;
            wsCost.Cell(r, 3).Value = c.SkuName;
            wsCost.Cell(r, 4).Value = c.CategoryCode;
            wsCost.Cell(r, 5).Value = c.Brand;
            wsCost.Cell(r, 6).Value = c.BaseUom;
            wsCost.Cell(r, 7).Value = c.BaseCostVnd; wsCost.Cell(r, 7).Style.NumberFormat.Format = "#,##0";
            wsCost.Cell(r, 8).Value = c.InboundFreightVnd; wsCost.Cell(r, 8).Style.NumberFormat.Format = "#,##0";
            wsCost.Cell(r, 9).Value = c.ImportDutyPct;
            wsCost.Cell(r, 10).Value = c.LandedCostVnd; wsCost.Cell(r, 10).Style.NumberFormat.Format = "#,##0";
            wsCost.Cell(r, 11).Value = c.VatRatePct;
            wsCost.Cell(r, 12).Value = c.AgingDays;
            StyleDataRow(wsCost, r, costHeaders.Length, i % 2 == 1);
        }

        // Sheet 5: Biểu phí Kênh bán 2026 & Guardrails
        var wsCh = wb.Worksheets.Add("PhiKenhVaGuardrail");
        string[] chHeaders = { "STT", "Mã kênh", "Tên kênh", "Loại", "Hoa hồng sàn %", "Thanh toán %", "Freeship Xtra %", "Affiliate %", "Thuế khấu trừ %", "Hoàn RTO %", "Đóng gói + PiShip (VND)" };
        double[] chWidths = { 6, 14, 28, 14, 15, 13, 15, 12, 15, 12, 22 };
        WriteHeaderRow(wsCh, chHeaders, chWidths);
        for (var i = 0; i < channels.Count; i++)
        {
            var ch = channels[i];
            var r = i + 2;
            wsCh.Cell(r, 1).Value = i + 1;
            wsCh.Cell(r, 2).Value = ch.ChannelCode;
            wsCh.Cell(r, 3).Value = ch.ChannelName;
            wsCh.Cell(r, 4).Value = ch.ChannelType;
            wsCh.Cell(r, 5).Value = ch.PlatformCommissionPct;
            wsCh.Cell(r, 6).Value = ch.PaymentFeePct;
            wsCh.Cell(r, 7).Value = ch.FreeshipXtraPct;
            wsCh.Cell(r, 8).Value = ch.AffiliateDefaultPct;
            wsCh.Cell(r, 9).Value = ch.PlatformTaxWithholdingPct;
            wsCh.Cell(r, 10).Value = ch.ExpectedReturnRtoPct;
            wsCh.Cell(r, 11).Value = ch.PackagingCostVnd + ch.PiShipFixedVnd;
            wsCh.Cell(r, 11).Style.NumberFormat.Format = "#,##0";
            StyleDataRow(wsCh, r, chHeaders.Length, i % 2 == 1);
        }

        // Sheet 6: Đối chiếu Đối thủ & Nhật ký Kiểm toán
        var wsComp = wb.Worksheets.Add("DoiThuVaAudit");
        string[] compHeaders = { "STT", "SKU", "Đối thủ", "Kênh", "Giá hiệu lực ĐT", "Giá của ta", "Giá sàn", "Chênh lệch %", "PPI", "Cảnh báo", "Circuit Breaker" };
        double[] compWidths = { 6, 20, 24, 12, 16, 16, 16, 13, 10, 20, 15 };
        WriteHeaderRow(wsComp, compHeaders, compWidths);
        for (var i = 0; i < competitors.Count; i++)
        {
            var cp = competitors[i];
            var r = i + 2;
            wsComp.Cell(r, 1).Value = i + 1;
            wsComp.Cell(r, 2).Value = cp.ItemCode;
            wsComp.Cell(r, 3).Value = cp.CompetitorName;
            wsComp.Cell(r, 4).Value = cp.CompetitorChannel;
            wsComp.Cell(r, 5).Value = cp.EffectiveCompetitorPriceVnd; wsComp.Cell(r, 5).Style.NumberFormat.Format = "#,##0";
            wsComp.Cell(r, 6).Value = cp.OurActivePriceVnd; wsComp.Cell(r, 6).Style.NumberFormat.Format = "#,##0";
            wsComp.Cell(r, 7).Value = cp.FloorPriceVnd; wsComp.Cell(r, 7).Style.NumberFormat.Format = "#,##0";
            wsComp.Cell(r, 8).Value = $"{cp.PriceGapPct:+0.0;-0.0;0.0}%";
            wsComp.Cell(r, 9).Value = cp.PpiIndex;
            wsComp.Cell(r, 10).Value = cp.AlertStatus;
            wsComp.Cell(r, 11).Value = cp.CircuitBreakerTriggered ? "BẬT" : "Tắt";
            StyleDataRow(wsComp, r, compHeaders.Length, i % 2 == 1);
        }

        var wsAudit = wb.Worksheets.Add("NhatKyKiemToan");
        string[] auditHeaders = { "STT", "Thời gian", "Hành động", "Bảng giá", "SKU", "Hạng", "Giá cũ", "Giá mới", "Biến động %", "Người thực hiện", "Lý do" };
        double[] auditWidths = { 6, 18, 20, 15, 20, 14, 15, 15, 12, 24, 44 };
        WriteHeaderRow(wsAudit, auditHeaders, auditWidths);
        for (var i = 0; i < audits.Count; i++)
        {
            var a = audits[i];
            var r = i + 2;
            wsAudit.Cell(r, 1).Value = i + 1;
            wsAudit.Cell(r, 2).Value = a.CreatedAt.ToString("yyyy-MM-dd HH:mm");
            wsAudit.Cell(r, 3).Value = a.Action;
            wsAudit.Cell(r, 4).Value = a.PriceListCode ?? "-";
            wsAudit.Cell(r, 5).Value = a.ItemCode ?? "-";
            wsAudit.Cell(r, 6).Value = a.Tier ?? "-";
            SetMoneyOrDash(wsAudit.Cell(r, 7), a.OldPriceVnd);
            SetMoneyOrDash(wsAudit.Cell(r, 8), a.NewPriceVnd);
            wsAudit.Cell(r, 9).Value = a.DeltaPct.HasValue ? $"{a.DeltaPct.Value:+0.0;-0.0;0.0}%" : "-";
            wsAudit.Cell(r, 10).Value = a.ActorId;
            wsAudit.Cell(r, 11).Value = a.Reason;
            StyleDataRow(wsAudit, r, auditHeaders.Length, i % 2 == 1);
        }

        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    public async Task<byte[]> BuildPricingPdfAsync(AppDbContext db, Guid orgId, string? scope = null)
    {
        EnsureFontResolver();

        var orgName = await db.Orgs.Where(o => o.Id == orgId).Select(o => o.Name).FirstOrDefaultAsync()
            ?? "Doanh nghiệp";

        var lists = await db.PriceLists.AsNoTracking()
            .Where(l => l.OrgId == orgId)
            .OrderByDescending(l => l.Status == "Active")
            .ThenByDescending(l => l.EffectiveFrom)
            .ToListAsync();

        var items = await db.PriceItems.AsNoTracking()
            .Where(i => i.OrgId == orgId && i.Tier != "Floor-Guardrail")
            .OrderBy(i => i.ItemCode)
            .ThenBy(i => i.Tier)
            .ToListAsync();

        var channels = await db.SalesChannelFees.AsNoTracking().Where(c => c.OrgId == orgId).OrderBy(c => c.ChannelCode).ToListAsync();
        var competitors = await db.CompetitorPrices.AsNoTracking().Where(c => c.OrgId == orgId).OrderByDescending(c => c.CapturedAt).Take(12).ToListAsync();
        var activeList = lists.FirstOrDefault(l => l.Status == "Active") ?? lists.FirstOrDefault();
        var skuRows = BuildSkuMatrix(lists, items);

        using var doc = new PdfDocument();
        doc.Info.Title = "Bảng Giá Bán & Quản Trị Biên Lợi Nhuận 2026";
        doc.Info.Author = "MiniPricing Enterprise";

        var fTitle = new XFont(FontFamilyName, 14, XFontStyle.Bold);
        var fSub = new XFont(FontFamilyName, 8.5, XFontStyle.Regular);
        var fSection = new XFont(FontFamilyName, 10, XFontStyle.Bold);
        var fHdr = new XFont(FontFamilyName, 7.5, XFontStyle.Bold);
        var fCell = new XFont(FontFamilyName, 7.5, XFontStyle.Regular);
        var fCellBold = new XFont(FontFamilyName, 7.5, XFontStyle.Bold);
        var fFoot = new XFont(FontFamilyName, 7.5, XFontStyle.Regular);

        var tealBrush = new XSolidBrush(XColor.FromArgb(15, 118, 110));
        var darkBrush = new XSolidBrush(XColor.FromArgb(15, 23, 42));
        var mutedBrush = new XSolidBrush(XColor.FromArgb(71, 85, 105));
        var stripeBrush = new XSolidBrush(XColor.FromArgb(248, 250, 252));
        var whiteBrush = XBrushes.White;
        var borderPen = new XPen(XColor.FromArgb(226, 232, 240), 0.5);
        var tealPen = new XPen(XColor.FromArgb(15, 118, 110), 1.2);

        const double margin = 28;
        PdfPage page = NewLandscapePage(doc);
        XGraphics gfx = XGraphics.FromPdfPage(page);
        double pageW = page.Width.Point;
        double pageH = page.Height.Point;
        double contentW = pageW - margin * 2;
        double y = margin;

        void DrawPageHeader()
        {
            gfx.DrawString("BẢNG GIÁ BÁN, BIỂU PHÍ KÊNH & QUẢN TRỊ BIÊN LỢI NHUẬN 2026", fTitle, tealBrush, new XRect(margin, y, contentW - 190, 20), XStringFormats.TopLeft);
            gfx.DrawString("Số văn bản: BG-2026/CSG", fHdr, tealBrush, new XRect(margin + contentW - 190, y, 190, 14), XStringFormats.TopRight);
            y += 18;
            var activeLabel = activeList != null ? $"{activeList.Code} — {activeList.Name}" : "Chưa kích hoạt";
            gfx.DrawString($"Đơn vị: {orgName}  |  Bảng giá hiệu lực: {activeLabel}", fSub, mutedBrush, new XRect(margin, y, contentW - 190, 14), XStringFormats.TopLeft);
            gfx.DrawString($"Ngày phát hành: {DateTime.Now:dd/MM/yyyy HH:mm}", fSub, mutedBrush, new XRect(margin + contentW - 190, y, 190, 14), XStringFormats.TopRight);
            y += 16;
            gfx.DrawLine(tealPen, margin, y, margin + contentW, y);
            y += 10;
        }

        void EnsureSpace(double needed)
        {
            if (y + needed > pageH - margin - 18)
            {
                gfx.Dispose();
                page = NewLandscapePage(doc);
                gfx = XGraphics.FromPdfPage(page);
                y = margin;
                DrawPageHeader();
            }
        }

        void DrawTable(string title, (string Header, double Weight, bool Right)[] cols, IReadOnlyList<string[]> rows)
        {
            EnsureSpace(45);
            gfx.DrawString(title, fSection, tealBrush, new XRect(margin, y, contentW, 16), XStringFormats.TopLeft);
            y += 16;

            var totalWeight = cols.Sum(c => c.Weight);
            var colWidths = cols.Select(c => contentW * (c.Weight / totalWeight)).ToArray();

            void DrawHeaderRow()
            {
                gfx.DrawRectangle(tealBrush, margin, y, contentW, 18);
                double x = margin;
                for (var i = 0; i < cols.Length; i++)
                {
                    var fmt = cols[i].Right ? XStringFormats.CenterRight : XStringFormats.CenterLeft;
                    gfx.DrawString(cols[i].Header, fHdr, whiteBrush, new XRect(x + 4, y, colWidths[i] - 8, 18), fmt);
                    x += colWidths[i];
                }
                y += 18;
            }

            DrawHeaderRow();

            for (var r = 0; r < rows.Count; r++)
            {
                if (y + 16 > pageH - margin - 20)
                {
                    gfx.Dispose();
                    page = NewLandscapePage(doc);
                    gfx = XGraphics.FromPdfPage(page);
                    y = margin;
                    DrawPageHeader();
                    DrawHeaderRow();
                }

                if (r % 2 == 1)
                    gfx.DrawRectangle(stripeBrush, margin, y, contentW, 16);

                double x = margin;
                var vals = rows[r];
                for (var c = 0; c < cols.Length; c++)
                {
                    var txt = c < vals.Length ? vals[c] : "";
                    if (txt.Length > 38 && colWidths[c] < 130) txt = txt[..35] + "...";
                    var fmt = cols[c].Right ? XStringFormats.CenterRight : XStringFormats.CenterLeft;
                    var font = c == 1 ? fCellBold : fCell;
                    gfx.DrawString(txt, font, darkBrush, new XRect(x + 4, y, colWidths[c] - 8, 16), fmt);
                    x += colWidths[c];
                }
                gfx.DrawLine(borderPen, margin, y + 16, margin + contentW, y + 16);
                y += 16;
            }
            y += 10;
        }

        DrawPageHeader();

        // Section 1: Price Lists
        var listCols = new (string, double, bool)[]
        {
            ("STT", 0.5, false),
            ("Mã bảng giá", 1.4, false),
            ("Tên chính sách giá", 3.2, false),
            ("Kênh", 1.1, false),
            ("Hiệu lực từ", 1.2, false),
            ("Hiệu lực đến", 1.2, false),
            ("Số SKU", 0.8, true),
            ("Trạng thái", 1.4, false)
        };
        var listRows = lists.Select((pl, idx) => new[]
        {
            (idx + 1).ToString(),
            pl.Code,
            pl.Name,
            pl.ChannelCode ?? "Omni",
            pl.EffectiveFrom.ToString("dd/MM/yyyy"),
            pl.EffectiveTo?.ToString("dd/MM/yyyy") ?? "Vô thời hạn",
            items.Count(i => i.PriceListId == pl.Id).ToString(),
            FormatListStatus(pl.Status)
        }).ToList();
        DrawTable($"1. Danh mục Bảng giá & Vòng đời ({lists.Count} bảng giá)", listCols, listRows);

        // Section 2: SKU Matrix
        var skuCols = new (string, double, bool)[]
        {
            ("STT", 0.5, false),
            ("Mã SKU", 1.8, false),
            ("Bảng giá", 1.1, false),
            ("Niêm yết", 1.2, true),
            ("MOQ 20", 1.1, true),
            ("MOQ 50", 1.1, true),
            ("MOQ 200", 1.1, true),
            ("Đại lý", 1.2, true),
            ("VIP/SR", 1.2, true),
            ("Giá sàn", 1.2, true)
        };
        var skuTableRows = skuRows.Select((s, idx) => new[]
        {
            (idx + 1).ToString(),
            s.ItemCode,
            s.ListCode,
            FormatMoneyCell(s.DefaultPrice),
            FormatMoneyCell(s.Moq20Price),
            FormatMoneyCell(s.Moq50Price),
            FormatMoneyCell(s.Moq200Price),
            FormatMoneyCell(s.DealerPrice),
            FormatMoneyCell(s.VipOrShowroomPrice),
            FormatMoneyCell(s.FloorPrice)
        }).ToList();
        DrawTable($"2. Ma trận Đơn giá Đa kênh & Bậc MOQ ({skuRows.Count} mã SKU)", skuCols, skuTableRows);

        // Section 3: Channel Fee Rules
        var chCols = new (string, double, bool)[]
        {
            ("STT", 0.5, false),
            ("Mã kênh", 1.2, false),
            ("Tên kênh bán", 2.8, false),
            ("Loại", 1.2, false),
            ("Sàn %", 0.9, true),
            ("Thanh toán %", 1.1, true),
            ("Freeship %", 1.0, true),
            ("Affiliate %", 1.0, true),
            ("RTO %", 0.9, true),
            ("Cố định (VND)", 1.3, true)
        };
        var chRows = channels.Select((ch, idx) => new[]
        {
            (idx + 1).ToString(),
            ch.ChannelCode,
            ch.ChannelName,
            ch.ChannelType,
            $"{ch.PlatformCommissionPct:0.0}%",
            $"{ch.PaymentFeePct:0.0}%",
            $"{ch.FreeshipXtraPct:0.0}%",
            $"{ch.AffiliateDefaultPct:0.0}%",
            $"{ch.ExpectedReturnRtoPct:0.0}%",
            $"{ch.PackagingCostVnd + ch.PiShipFixedVnd:N0}"
        }).ToList();
        DrawTable($"3. Biểu phí Kênh bán & Sàn TMĐT 2026 ({channels.Count} kênh)", chCols, chRows);

        // Section 4: Competitor Benchmark
        if (competitors.Count > 0)
        {
            var cpCols = new (string, double, bool)[]
            {
                ("STT", 0.5, false),
                ("SKU", 1.8, false),
                ("Đối thủ", 2.0, false),
                ("Kênh", 1.0, false),
                ("Giá đối thủ", 1.3, true),
                ("Giá của ta", 1.3, true),
                ("PPI", 0.8, true),
                ("Trạng thái cảnh báo", 1.8, false)
            };
            var cpRows = competitors.Select((c, idx) => new[]
            {
                (idx + 1).ToString(),
                c.ItemCode,
                c.CompetitorName,
                c.CompetitorChannel,
                $"{c.EffectiveCompetitorPriceVnd:N0}",
                $"{c.OurActivePriceVnd:N0}",
                $"{c.PpiIndex:0.0}",
                c.CircuitBreakerTriggered ? "CẦU CHÌ BẬT (Dumping)" : c.AlertStatus
            }).ToList();
            DrawTable("4. Đối chiếu Giá Đối thủ & Hàng đợi Chiến tranh giá", cpCols, cpRows);
        }

        // Signature Block
        EnsureSpace(92);
        gfx.DrawString("5. KHUNG KÝ DUYỆT & BAN HÀNH CHÍNH THỨC", fSection, tealBrush, new XRect(margin, y, contentW, 16), XStringFormats.TopLeft);
        y += 18;
        var boxW = (contentW - 24) / 3.0;
        string[] signTitles = { "NGƯỜI LẬP BIỂU", "TRƯỞNG PHÒNG KINH DOANH", "GIÁM ĐỐC TÀI CHÍNH / CFO" };
        string[] signSubs = { "Phòng Quản trị Giá (Maker)", "Kiểm tra & Duyệt Cấp 1 (L1)", "Ký duyệt & Đóng dấu (L2)" };
        for (var s = 0; s < 3; s++)
        {
            var bx = margin + s * (boxW + 12);
            gfx.DrawRectangle(borderPen, stripeBrush, bx, y, boxW, 66);
            gfx.DrawString(signTitles[s], fHdr, tealBrush, new XRect(bx, y + 6, boxW, 14), XStringFormats.TopCenter);
            gfx.DrawString(signSubs[s], fCell, mutedBrush, new XRect(bx, y + 19, boxW, 12), XStringFormats.TopCenter);
            gfx.DrawString("........................................", fCell, mutedBrush, new XRect(bx, y + 48, boxW, 12), XStringFormats.TopCenter);
        }

        gfx.Dispose();

        // Page footers
        for (var p = 0; p < doc.PageCount; p++)
        {
            using var pgfx = XGraphics.FromPdfPage(doc.Pages[p]);
            pgfx.DrawString("MiniPricing Enterprise · Biểu giá & Quản trị Biên lợi nhuận 2026", fFoot, mutedBrush,
                new XRect(margin, doc.Pages[p].Height.Point - 20, 400, 14), XStringFormats.TopLeft);
            pgfx.DrawString($"Trang {p + 1} / {doc.PageCount}", fFoot, mutedBrush,
                new XRect(doc.Pages[p].Width.Point - margin - 120, doc.Pages[p].Height.Point - 20, 120, 14), XStringFormats.TopRight);
        }

        using var ms = new MemoryStream();
        doc.Save(ms, false);
        return ms.ToArray();
    }

    public byte[] BuildGenericExcel(string sheetName, string[] headers, IEnumerable<object?[]> rows)
    {
        using var wb = new XLWorkbook();
        var ws = wb.Worksheets.Add(sheetName);
        var widths = headers.Select(h => Math.Max(14.0, Math.Min(36.0, h.Length + 6.0))).ToArray();
        WriteHeaderRow(ws, headers, widths);
        var r = 2;
        foreach (var row in rows)
        {
            for (var c = 0; c < headers.Length && c < row.Length; c++)
            {
                var v = row[c];
                if (v is decimal dm) { ws.Cell(r, c + 1).Value = dm; ws.Cell(r, c + 1).Style.NumberFormat.Format = "#,##0"; }
                else if (v is long lg) { ws.Cell(r, c + 1).Value = lg; ws.Cell(r, c + 1).Style.NumberFormat.Format = "#,##0"; }
                else if (v is int iv) { ws.Cell(r, c + 1).Value = iv; }
                else ws.Cell(r, c + 1).Value = v?.ToString() ?? "";
            }
            StyleDataRow(ws, r, headers.Length, (r - 2) % 2 == 1);
            r++;
        }
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    public byte[] BuildGenericPdf(string title, string subtitle, (string Label, string Value)[] kpis, string[] headers, double[] colWeights, bool[] rightAlign, List<string[]> rows)
    {
        EnsureFontResolver();
        using var doc = new PdfDocument();
        const double margin = 28;
        var page = NewLandscapePage(doc);
        var gfx = XGraphics.FromPdfPage(page);
        var contentW = page.Width.Point - margin * 2;
        double y = margin;

        var tealBrush = new XSolidBrush(XColor.FromArgb(15, 118, 110));
        var tealLight = new XSolidBrush(XColor.FromArgb(240, 253, 250));
        var stripeBrush = new XSolidBrush(XColor.FromArgb(248, 250, 252));
        var darkBrush = new XSolidBrush(XColor.FromArgb(15, 23, 42));
        var mutedBrush = new XSolidBrush(XColor.FromArgb(100, 116, 139));
        var borderPen = new XPen(XColor.FromArgb(203, 213, 225), 0.6);

        var fTitle = new XFont(FontFamilyName, 14, XFontStyle.Bold);
        var fSub = new XFont(FontFamilyName, 8.5, XFontStyle.Regular);
        var fHdr = new XFont(FontFamilyName, 7.8, XFontStyle.Bold);
        var fCell = new XFont(FontFamilyName, 7.8, XFontStyle.Regular);
        var fKpiLbl = new XFont(FontFamilyName, 7.2, XFontStyle.Bold);
        var fKpiVal = new XFont(FontFamilyName, 11, XFontStyle.Bold);

        gfx.DrawRectangle(tealBrush, margin, y, contentW, 44);
        gfx.DrawString(title, fTitle, XBrushes.White, new XRect(margin + 12, y + 6, contentW - 24, 20), XStringFormats.TopLeft);
        gfx.DrawString(subtitle, fSub, new XSolidBrush(XColor.FromArgb(204, 251, 241)), new XRect(margin + 12, y + 26, contentW - 24, 14), XStringFormats.TopLeft);
        y += 52;

        if (kpis.Length > 0)
        {
            var kw = (contentW - (kpis.Length - 1) * 8) / kpis.Length;
            for (var i = 0; i < kpis.Length; i++)
            {
                var kx = margin + i * (kw + 8);
                gfx.DrawRectangle(borderPen, tealLight, kx, y, kw, 36);
                gfx.DrawString(kpis[i].Label, fKpiLbl, mutedBrush, new XRect(kx + 8, y + 5, kw - 16, 12), XStringFormats.TopLeft);
                gfx.DrawString(kpis[i].Value, fKpiVal, darkBrush, new XRect(kx + 8, y + 17, kw - 16, 16), XStringFormats.TopLeft);
            }
            y += 44;
        }

        var sumW = colWeights.Sum();
        var widths = colWeights.Select(w => contentW * (w / sumW)).ToArray();

        void DrawHdr()
        {
            var x = margin;
            for (var i = 0; i < headers.Length; i++)
            {
                gfx.DrawRectangle(borderPen, tealBrush, x, y, widths[i], 20);
                gfx.DrawString(headers[i], fHdr, XBrushes.White, new XRect(x + 4, y + 4, widths[i] - 8, 13),
                    rightAlign[i] ? XStringFormats.TopRight : XStringFormats.TopLeft);
                x += widths[i];
            }
            y += 20;
        }

        DrawHdr();
        for (var r = 0; r < rows.Count; r++)
        {
            if (y + 18 > page.Height.Point - 32)
            {
                gfx.Dispose();
                page = NewLandscapePage(doc);
                gfx = XGraphics.FromPdfPage(page);
                y = margin;
                DrawHdr();
            }
            var x = margin;
            var bg = r % 2 == 1 ? stripeBrush : XBrushes.White;
            for (var c = 0; c < headers.Length; c++)
            {
                gfx.DrawRectangle(borderPen, bg, x, y, widths[c], 17);
                var val = c < rows[r].Length ? (rows[r][c] ?? "") : "";
                if (val.Length > 40) val = val[..38] + "…";
                gfx.DrawString(val, fCell, darkBrush, new XRect(x + 4, y + 3, widths[c] - 8, 12),
                    rightAlign[c] ? XStringFormats.TopRight : XStringFormats.TopLeft);
                x += widths[c];
            }
            y += 17;
        }

        gfx.Dispose();
        for (var p = 0; p < doc.PageCount; p++)
        {
            using var pgfx = XGraphics.FromPdfPage(doc.Pages[p]);
            pgfx.DrawString($"MiniPricing Enterprise · Trang {p + 1}/{doc.PageCount}", fSub, mutedBrush,
                new XRect(margin, doc.Pages[p].Height.Point - 20, contentW, 14), XStringFormats.TopRight);
        }

        using var ms = new MemoryStream();
        doc.Save(ms, false);
        return ms.ToArray();
    }

    private static PdfPage NewLandscapePage(PdfDocument doc)
    {
        var page = doc.AddPage();
        page.Size = PageSize.A4;
        page.Orientation = PageOrientation.Landscape;
        return page;
    }

    private sealed class SystemTrueTypeFontResolver : IFontResolver
    {
        private readonly byte[] _regular;
        private readonly byte[] _bold;
        private readonly byte[] _italic;

        public string DefaultFontName => FontFamilyName;

        public SystemTrueTypeFontResolver()
        {
            _regular = LoadFirstFont(
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
                @"C:\Windows\Fonts\arial.ttf",
                @"C:\Windows\Fonts\segoeui.ttf",
                @"C:\Windows\Fonts\tahoma.ttf");

            _bold = LoadFirstFontOrNull(
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
                @"C:\Windows\Fonts\arialbd.ttf",
                @"C:\Windows\Fonts\segoeuib.ttf",
                @"C:\Windows\Fonts\tahomabd.ttf") ?? _regular;

            _italic = LoadFirstFontOrNull(
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf",
                "/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf",
                @"C:\Windows\Fonts\ariali.ttf",
                @"C:\Windows\Fonts\segoeuii.ttf") ?? _regular;
        }

        private static byte[] LoadFirstFont(params string[] paths) =>
            LoadFirstFontOrNull(paths) ?? throw new FileNotFoundException("Không tìm thấy font TrueType Unicode tiếng Việt.");

        private static byte[]? LoadFirstFontOrNull(params string[] paths)
        {
            foreach (var p in paths)
            {
                if (File.Exists(p)) return File.ReadAllBytes(p);
            }
            return null;
        }

        public byte[] GetFont(string faceName) => faceName switch
        {
            "mp-bold" => _bold,
            "mp-italic" => _italic,
            _ => _regular
        };

        public FontResolverInfo ResolveTypeface(string familyName, bool isBold, bool isItalic)
        {
            if (isBold) return new FontResolverInfo("mp-bold");
            if (isItalic) return new FontResolverInfo("mp-italic");
            return new FontResolverInfo("mp-regular");
        }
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
            var floor = skuItems.Where(x => x.FloorPriceVnd.HasValue).Select(x => x.FloorPriceVnd).FirstOrDefault();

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
        Dictionary<(long PriceListId, string ItemCode), decimal> defaultByListAndSku,
        List<CustomerTier> masterTiers)
    {
        var tierMap = masterTiers.ToDictionary(t => t.TierCode, StringComparer.OrdinalIgnoreCase);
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
                        discounts.Add((def - it.Price) / def * 100m);
                }

                var ckText = string.Equals(tier, "Default", StringComparison.OrdinalIgnoreCase)
                    ? "0.0% (Giá chuẩn)"
                    : discounts.Count > 0
                        ? $"{Math.Round(discounts.Average(), 1):0.0}%"
                        : "Theo thỏa thuận";

                tierMap.TryGetValue(tier, out var mt);
                var groupName = mt?.TierGroup ?? "Phân hạng mở rộng";
                var ruleNote = mt != null
                    ? $"{mt.TierName} · CK mặc định {mt.DefaultDiscountPct:0.0}% · Công nợ {mt.CreditTermDays} ngày"
                    : "Áp dụng theo bảng giá đang hiệu lực";
                return new TierPolicyRow(tier, groupName, g.Count(), avgPrice, ckText, ruleNote);
            })
            .ToList();
    }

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
        else cell.Value = "-";
    }

    private static string FormatMoneyCell(decimal? value) =>
        value.HasValue ? $"{value.Value:N0}" : "—";

    private static string FormatListStatus(string? status) => status switch
    {
        "Active" => "Đang hiệu lực",
        "Draft" => "Bản nháp",
        "MarginSimulated" => "Đã mô phỏng biên",
        "PendingApproval" => "Chờ phê duyệt",
        "Scheduled" => "Lên lịch",
        "Expired" => "Hết hiệu lực",
        "Archived" => "Lưu trữ",
        "Suspended" => "Tạm dừng",
        "Rejected" => "Từ chối",
        _ => status ?? "-"
    };

    public byte[] BuildGenericExcel(string sheetName, string[] headers, IReadOnlyList<string[]> rows)
    {
        using var wb = new XLWorkbook();
        var ws = wb.Worksheets.Add(sheetName.Length > 31 ? sheetName[..31] : sheetName);
        var widths = headers.Select(h => Math.Clamp(h.Length + 8, 12, 34) * 1.0).ToArray();
        WriteHeaderRow(ws, headers, widths);
        var r = 2;
        foreach (var row in rows)
        {
            for (var c = 0; c < headers.Length; c++)
                ws.Cell(r, c + 1).Value = c < row.Length ? row[c] : "";
            StyleDataRow(ws, r, headers.Length, r % 2 == 1);
            r++;
        }
        ws.Columns().AdjustToContents(1, 50);
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    public byte[] BuildGenericPdf(string title, string subtitle, (string Header, double Weight, bool Right)[] cols, IReadOnlyList<string[]> rows)
    {
        EnsureFontResolver();
        using var doc = new PdfDocument();
        doc.Info.Title = title;
        doc.Info.Author = "MiniPricing Enterprise";

        var fTitle = new XFont(FontFamilyName, 13, XFontStyle.Bold);
        var fSub = new XFont(FontFamilyName, 8.5, XFontStyle.Regular);
        var fHdr = new XFont(FontFamilyName, 7.5, XFontStyle.Bold);
        var fCell = new XFont(FontFamilyName, 7.5, XFontStyle.Regular);
        var tealBrush = new XSolidBrush(XColor.FromArgb(15, 118, 110));
        var darkBrush = new XSolidBrush(XColor.FromArgb(15, 23, 42));
        var mutedBrush = new XSolidBrush(XColor.FromArgb(71, 85, 105));
        var stripeBrush = new XSolidBrush(XColor.FromArgb(248, 250, 252));
        var whiteBrush = XBrushes.White;
        var borderPen = new XPen(XColor.FromArgb(226, 232, 240), 0.5);
        var tealPen = new XPen(XColor.FromArgb(15, 118, 110), 1.1);

        const double margin = 28;
        PdfPage page = NewLandscapePage(doc);
        XGraphics gfx = XGraphics.FromPdfPage(page);
        double pageW = page.Width.Point;
        double pageH = page.Height.Point;
        double contentW = pageW - margin * 2;
        double y = margin;

        void DrawPageHeader()
        {
            gfx.DrawString(title, fTitle, tealBrush, new XRect(margin, y, contentW - 150, 18), XStringFormats.TopLeft);
            gfx.DrawString($"Ngày in: {DateTime.Now:dd/MM/yyyy HH:mm}", fSub, mutedBrush, new XRect(margin + contentW - 150, y, 150, 14), XStringFormats.TopRight);
            y += 18;
            gfx.DrawString(subtitle, fSub, mutedBrush, new XRect(margin, y, contentW, 14), XStringFormats.TopLeft);
            y += 15;
            gfx.DrawLine(tealPen, margin, y, margin + contentW, y);
            y += 8;
        }

        var totalW = cols.Sum(c => c.Weight);
        var colWidths = cols.Select(c => contentW * (c.Weight / totalW)).ToArray();

        void DrawHeaderRow()
        {
            gfx.DrawRectangle(tealBrush, margin, y, contentW, 18);
            double x = margin;
            for (var i = 0; i < cols.Length; i++)
            {
                var fmt = cols[i].Right ? XStringFormats.CenterRight : XStringFormats.CenterLeft;
                gfx.DrawString(cols[i].Header, fHdr, whiteBrush, new XRect(x + 4, y, colWidths[i] - 8, 18), fmt);
                x += colWidths[i];
            }
            y += 18;
        }

        DrawPageHeader();
        DrawHeaderRow();

        for (var r = 0; r < rows.Count; r++)
        {
            if (y + 16 > pageH - margin - 18)
            {
                gfx.Dispose();
                page = NewLandscapePage(doc);
                gfx = XGraphics.FromPdfPage(page);
                y = margin;
                DrawPageHeader();
                DrawHeaderRow();
            }
            if (r % 2 == 1) gfx.DrawRectangle(stripeBrush, margin, y, contentW, 16);
            double x = margin;
            var vals = rows[r];
            for (var c = 0; c < cols.Length; c++)
            {
                var txt = c < vals.Length ? (vals[c] ?? "") : "";
                if (txt.Length > 42 && colWidths[c] < 130) txt = txt[..39] + "...";
                var fmt = cols[c].Right ? XStringFormats.CenterRight : XStringFormats.CenterLeft;
                gfx.DrawString(txt, fCell, darkBrush, new XRect(x + 4, y, colWidths[c] - 8, 16), fmt);
                x += colWidths[c];
            }
            gfx.DrawLine(borderPen, margin, y + 16, margin + contentW, y + 16);
            y += 16;
        }
        gfx.Dispose();

        using var ms = new MemoryStream();
        doc.Save(ms, false);
        return ms.ToArray();
    }
}
