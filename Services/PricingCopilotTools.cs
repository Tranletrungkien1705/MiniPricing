using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;
using VinaCore.Core.Copilot;

namespace MiniPricing.Services;

internal static partial class PricingCopilotHelper
{
    public static IServiceScope CreateTenantScope(IServiceScopeFactory scopeFactory, CopilotActorContext actor)
    {
        var scope = scopeFactory.CreateScope();
        var tenant = scope.ServiceProvider.GetRequiredService<ITenantContext>();
        if (Guid.TryParse(actor.TenantId, out var tid) && tid != Guid.Empty)
        {
            tenant.OrgId = tid;
        }
        return scope;
    }

    public static string? ExtractStringArg(IReadOnlyDictionary<string, object?> args, params string[] keys)
    {
        foreach (var k in keys)
        {
            if (args.TryGetValue(k, out var val) && val is not null)
            {
                var s = val.ToString()?.Trim();
                if (!string.IsNullOrWhiteSpace(s)) return s;
            }
        }
        return null;
    }

    public static string ExtractSkuCode(IReadOnlyDictionary<string, object?> args, string fallback = "DEN-MAN-HINH-PRO")
    {
        var explicitSku = ExtractStringArg(args, "itemCode", "sku", "code");
        if (!string.IsNullOrWhiteSpace(explicitSku) &&
            !explicitSku.StartsWith("PL-", StringComparison.OrdinalIgnoreCase) &&
            !explicitSku.Equals("TIKTOK", StringComparison.OrdinalIgnoreCase) &&
            !explicitSku.Equals("SHOPEE", StringComparison.OrdinalIgnoreCase))
        {
            return explicitSku.ToUpperInvariant();
        }
        var query = (ExtractStringArg(args, "query") ?? string.Empty).ToUpperInvariant();
        var m = SkuRegex().Match(query);
        return m.Success ? m.Value : fallback;
    }

    public static string ExtractChannel(IReadOnlyDictionary<string, object?> args, string fallback = "TIKTOK")
    {
        var explicitChannel = ExtractStringArg(args, "channelCode", "channel");
        if (!string.IsNullOrWhiteSpace(explicitChannel)) return explicitChannel.ToUpperInvariant();
        var query = (ExtractStringArg(args, "query") ?? string.Empty).ToUpperInvariant();
        var m = ChannelRegex().Match(query);
        return m.Success ? m.Value : fallback;
    }

    public static string ExtractTier(IReadOnlyDictionary<string, object?> args, string channelCode)
    {
        var explicitTier = ExtractStringArg(args, "tier", "customerTierCode");
        if (!string.IsNullOrWhiteSpace(explicitTier)) return explicitTier;
        var query = ExtractStringArg(args, "query") ?? string.Empty;
        var norm = VinaVietnameseIntentRouter.Normalize(query);
        if (norm.Contains("b2b-moq200") || norm.Contains("moq 200") || norm.Contains("moq200")) return "B2B-MOQ200";
        if (norm.Contains("b2b-moq50") || norm.Contains("moq 50") || norm.Contains("moq50")) return "B2B-MOQ50";
        if (norm.Contains("b2b")) return "B2B-MOQ20";
        if (norm.Contains("dealer") || norm.Contains("dai ly")) return "Dealer";
        if (norm.Contains("vip")) return "VIP";
        return channelCode switch
        {
            "TIKTOK" => "Retail-TikTok",
            "SHOPEE" => "Retail-Shopee",
            "DEALER" => "Dealer",
            "B2B" => "B2B-MOQ20",
            _ => "Default"
        };
    }

    public static int ExtractQty(IReadOnlyDictionary<string, object?> args, int fallback = 1)
    {
        foreach (var k in new[] { "qty", "quantity", "soLuong" })
        {
            if (args.TryGetValue(k, out var raw) && raw is not null && int.TryParse(raw.ToString(), out var q) && q > 0)
                return q;
        }
        var query = ExtractStringArg(args, "query") ?? string.Empty;
        var m = QtyRegex().Match(query);
        if (m.Success && int.TryParse(m.Groups[1].Value, out var parsed) && parsed > 0)
            return parsed;
        return fallback;
    }

    public static decimal? ExtractMoneyVnd(IReadOnlyDictionary<string, object?> args, params string[] keys)
    {
        foreach (var k in keys)
        {
            if (args.TryGetValue(k, out var raw) && raw is not null)
            {
                if (raw is decimal dc && dc > 0) return dc;
                if (raw is long l && l > 0) return l;
                if (raw is int i && i > 0) return i;
                var parsed = ParseVietnameseMoney(raw.ToString());
                if (parsed.HasValue && parsed.Value > 0) return parsed.Value;
            }
        }
        return ParseVietnameseMoney(ExtractStringArg(args, "query"));
    }

    private static decimal? ParseVietnameseMoney(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;

        var mil = MillionMoneyRegex().Match(text);
        if (mil.Success && decimal.TryParse(mil.Groups[1].Value.Replace(',', '.'), NumberStyles.Number, CultureInfo.InvariantCulture, out var mv) && mv > 0)
            return Math.Round(mv * 1_000_000m, 0);

        var thou = ThousandMoneyRegex().Match(text);
        if (thou.Success && decimal.TryParse(thou.Groups[1].Value.Replace(',', '.'), NumberStyles.Number, CultureInfo.InvariantCulture, out var kv) && kv > 0)
            return Math.Round(kv * 1_000m, 0);

        var fmt = FormattedVndRegex().Match(text);
        if (fmt.Success)
        {
            var digits = new string(fmt.Value.Where(char.IsDigit).ToArray());
            if (decimal.TryParse(digits, out var dv) && dv >= 1_000m) return dv;
        }

        foreach (Match m in PlainDigitsRegex().Matches(text))
        {
            if (decimal.TryParse(m.Value, out var pv) && pv >= 10_000m) return pv;
        }
        return null;
    }

    public static string BuildActorEmail(CopilotActorContext actor)
        => string.IsNullOrWhiteSpace(actor.Email) ? $"{actor.UserId}@minipricing.vn" : actor.Email;

    [GeneratedRegex(@"\b(?:XM|HY|PT|DV|BH|DEN|HUB|GIA|BINH|QUA)-[A-Z0-9-]{2,20}\b")]
    private static partial Regex SkuRegex();

    [GeneratedRegex(@"\b(TIKTOK|SHOPEE|LAZADA|SHOWROOM|DEALER|B2B)\b")]
    private static partial Regex ChannelRegex();

    [GeneratedRegex(@"\b(?:sl|số\s*lượng|qty)?\s*(\d{1,5})\s*(?:cái|chiếc|bộ|set|xe|gói|sp|đơn vị)\b", RegexOptions.IgnoreCase)]
    private static partial Regex QtyRegex();

    [GeneratedRegex(@"(\d+(?:[.,]\d+)?)\s*(?:triệu|trieu|tr)(?!\w)", RegexOptions.IgnoreCase)]
    private static partial Regex MillionMoneyRegex();

    [GeneratedRegex(@"(\d+(?:[.,]\d+)?)\s*(?:nghìn|nghin|k)(?!\w)", RegexOptions.IgnoreCase)]
    private static partial Regex ThousandMoneyRegex();

    [GeneratedRegex(@"\b\d{1,3}(?:[.,]\d{3}){1,4}(?![.,\d])")]
    private static partial Regex FormattedVndRegex();

    [GeneratedRegex(@"\b\d{5,12}(?!\d)")]
    private static partial Regex PlainDigitsRegex();
}

public sealed class LookupSkuPriceByChannelTierTool(IServiceScopeFactory scopeFactory) : IVinaCopilotTool
{
    public string Name => "lookup_sku_price_by_channel_tier";
    public string DisplayName => "Tra cứu Giá SKU theo Kênh & Hạng Khách hàng";
    public string Description => "Tra cứu đơn giá bán hiện hành, thuế VAT và thành tiền đơn hàng theo SKU, kênh bán (TikTok/Shopee/B2B/Dealer/Showroom), hạng khách và số lượng MOQ.";
    public CopilotAccessMode AccessMode => CopilotAccessMode.ReadOnly;
    public IReadOnlyList<string> AllowedRoles => ["Admin", "PricingAdmin", "SystemAdmin", "PricingAnalyst", "Pricing Analyst", "SalesManager", "Sales Manager", "Sales", "Manager", "User"];
    public IReadOnlyList<VinaCopilotParameter> Parameters =>
    [
        new("itemCode", "string", "Mã SKU (VD: DEN-MAN-HINH-PRO, HUB-USBC-8IN1, XM-ALPHA-150)", true),
        new("channel", "string", "Kênh bán (TIKTOK, SHOPEE, B2B, DEALER, SHOWROOM)", false),
        new("tier", "string", "Hạng khách hàng (Default, Dealer, VIP, B2B-MOQ20, Retail-TikTok...)", false),
        new("qty", "integer", "Số lượng mua (áp dụng bậc MOQ nếu có)", false)
    ];
    public IReadOnlyList<string> VietnameseKeywords =>
        ["tra gia", "gia sku", "gia ban", "lookup sku", "tra cuu gia", "don gia", "bao nhieu tien", "gia theo kenh", "moq"];

    public async Task<CopilotToolResult> ExecuteAsync(IReadOnlyDictionary<string, object?> arguments, CopilotActorContext actor, CancellationToken ct = default)
    {
        using var scope = PricingCopilotHelper.CreateTenantScope(scopeFactory, actor);
        var svc = scope.ServiceProvider.GetRequiredService<IPricingService>();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var orgId = scope.ServiceProvider.GetRequiredService<ITenantContext>().OrgId;

        var sku = PricingCopilotHelper.ExtractSkuCode(arguments, "DEN-MAN-HINH-PRO");
        var channel = PricingCopilotHelper.ExtractChannel(arguments, "TIKTOK");
        var tier = PricingCopilotHelper.ExtractTier(arguments, channel);
        var qty = PricingCopilotHelper.ExtractQty(arguments, 1);

        var el = JsonSerializer.SerializeToElement(await svc.ResolvePriceAsync(sku, tier, null, qty, channel));
        var found = el.GetProperty("found").GetBoolean();
        if (!found)
        {
            return new CopilotToolResult($"Không tìm thấy bảng giá Active cho SKU **{sku}** trên kênh **{channel}** (Hạng **{tier}**).");
        }

        var skuName = el.GetProperty("skuName").GetString() ?? sku;
        var resolvedTier = el.GetProperty("tier").GetString() ?? tier;
        var price = el.GetProperty("price").GetDecimal();
        var preTax = el.GetProperty("preTaxUnitPrice").GetDecimal();
        var vatPct = el.GetProperty("vatRatePct").GetDecimal();
        var lineTotal = el.GetProperty("lineTotalVnd").GetDecimal();
        var priceList = el.GetProperty("priceList").GetString() ?? "-";

        var pc = await db.ProductCosts.AsNoTracking().FirstOrDefaultAsync(x => x.OrgId == orgId && x.ItemCode == sku, ct);
        var allTiers = (await db.PriceItems.AsNoTracking()
            .Join(db.PriceLists.AsNoTracking().Where(l => l.OrgId == orgId && l.Status == "Active"),
                pi => pi.PriceListId, pl => pl.Id, (pi, pl) => new { pi, pl })
            .Where(x => x.pi.OrgId == orgId && x.pi.ItemCode == sku && x.pi.Tier != "Floor-Guardrail")
            .ToListAsync(ct))
            .OrderByDescending(x => x.pi.Price)
            .ToList();

        var rows = new List<IReadOnlyList<string>>
        {
            new[] { sku, $"{channel} / {resolvedTier} (SL {qty})", priceList, price.ToString("N0") + " đ", preTax.ToString("N0") + " đ", vatPct.ToString("0.#") + "%", lineTotal.ToString("N0") + " đ" }
        };
        foreach (var t in allTiers.Take(5))
        {
            if (string.Equals(t.pi.Tier, resolvedTier, StringComparison.OrdinalIgnoreCase)) continue;
            rows.Add(new[]
            {
                sku,
                $"{t.pi.Tier} (MOQ {t.pi.MinQty}+)",
                t.pl.Code,
                t.pi.Price.ToString("N0") + " đ",
                (t.pi.LandedCostSnapshot ?? pc?.LandedCostVnd ?? 0m).ToString("N0") + " đ (Landed)",
                (t.pi.NetMarginPct ?? 0m).ToString("0.0") + "% margin",
                t.pi.GuardrailStatus
            });
        }

        return new CopilotToolResult(
            Summary: $"SKU **{sku}** ({skuName}) kênh **{channel}** / hạng **{resolvedTier}** (Bảng giá **{priceList}**): Đơn giá **{price:N0} đ** (Trước VAT {preTax:N0} đ, VAT {vatPct:0.#}%) · Tổng {qty} sp = **{lineTotal:N0} đ**.",
            EntityCode: sku,
            Table: new CopilotTableData(
                Title: $"Bảng giá Đa kênh SKU {sku}",
                Columns: ["SKU", "Kênh / Hạng", "Bảng giá", "Giá niêm yết", "Trước thuế / Landed", "VAT / Margin", "Thành tiền / Trạng thái"],
                Rows: rows),
            ExportLinks:
            [
                new("Xuất Excel Bảng giá (.xlsx)", "xlsx", "/api/v1/export/pricing.xlsx"),
                new("In PDF Chính sách Giá", "pdf", "/api/v1/export/pricing.pdf")
            ]);
    }
}

public sealed class SimulateMarginAndBreakevenTool(IServiceScopeFactory scopeFactory) : IVinaCopilotTool
{
    public string Name => "simulate_margin_and_breakeven";
    public string DisplayName => "Mô phỏng Biên lợi nhuận & Điểm Hòa vốn Kênh";
    public string Description => "Tính thác chi phí sàn TMĐT 2026, điểm hòa vốn (Break-even), giá sàn Guardrail và biên lợi nhuận ròng cho SKU.";
    public CopilotAccessMode AccessMode => CopilotAccessMode.ReadOnly;
    public IReadOnlyList<string> AllowedRoles => ["Admin", "PricingAdmin", "SystemAdmin", "PricingAnalyst", "Pricing Analyst", "SalesManager", "Sales Manager", "Sales", "Manager", "User"];
    public IReadOnlyList<VinaCopilotParameter> Parameters =>
    [
        new("itemCode", "string", "Mã SKU cần mô phỏng", true),
        new("channel", "string", "Kênh bán (TIKTOK, SHOPEE, SHOWROOM, B2B, DEALER)", false),
        new("customPrice", "number", "Đơn giá giả lập VND (tùy chọn)", false),
        new("qty", "integer", "Số lượng giả lập", false)
    ];
    public IReadOnlyList<string> VietnameseKeywords =>
        ["mo phong", "bien loi nhuan", "hoa von", "break-even", "breakeven", "margin", "gia san", "guardrail", "waterfall", "simulate"];

    public async Task<CopilotToolResult> ExecuteAsync(IReadOnlyDictionary<string, object?> arguments, CopilotActorContext actor, CancellationToken ct = default)
    {
        using var scope = PricingCopilotHelper.CreateTenantScope(scopeFactory, actor);
        var svc = scope.ServiceProvider.GetRequiredService<IPricingService>();

        var sku = PricingCopilotHelper.ExtractSkuCode(arguments, "DEN-MAN-HINH-PRO");
        var channel = PricingCopilotHelper.ExtractChannel(arguments, "TIKTOK");
        var tier = PricingCopilotHelper.ExtractTier(arguments, channel);
        var qty = PricingCopilotHelper.ExtractQty(arguments, 1);
        var customPrice = PricingCopilotHelper.ExtractMoneyVnd(arguments, "customPrice", "price", "requestedPrice");

        var simObj = await svc.SimulateDynamicPriceAsync(new SimulatorRequestDto(sku, channel, tier, qty, 0m, 0m, customPrice));
        var el = JsonSerializer.SerializeToElement(simObj);

        var finalPrice = el.GetProperty("finalCustomerPriceVnd").GetDecimal();
        var landed = el.GetProperty("landedCostVnd").GetDecimal();
        var totalFee = el.GetProperty("channelFees").GetProperty("totalChannelFeeVnd").GetDecimal();
        var breakEven = el.GetProperty("breakEvenPriceVnd").GetDecimal();
        var floorPrice = el.GetProperty("floorPriceVnd").GetDecimal();
        var netContrib = el.GetProperty("netContributionVnd").GetDecimal();
        var netMargin = el.GetProperty("netMarginPct").GetDecimal();
        var verdict = el.GetProperty("guardrail").GetProperty("verdict").GetString() ?? "PASS";
        var reason = el.GetProperty("guardrail").GetProperty("reason").GetString() ?? "";

        IReadOnlyList<IReadOnlyList<string>> rows =
        [
            ["Giá bán đến tay khách", finalPrice.ToString("N0") + " đ", $"Kênh {channel} · Hạng {tier}"],
            ["Giá vốn Landed Cost", landed.ToString("N0") + " đ", "Giá nhập kho bình quân"],
            ["Tổng phí Kênh + Hoàn RTO", totalFee.ToString("N0") + " đ", "Hoa hồng + Thanh toán + Freeship + Tax"],
            ["Điểm hòa vốn (Break-even)", breakEven.ToString("N0") + " đ", "Mức giá NetMargin = 0%"],
            ["Giá sàn Guardrail", floorPrice.ToString("N0") + " đ", $"Kết luận: {verdict}"],
            ["Lợi nhuận ròng / sp", $"{netContrib:N0} đ ({netMargin:0.0}%)", reason]
        ];

        return new CopilotToolResult(
            Summary: $"Mô phỏng **{sku}** trên **{channel}** (Giá {finalPrice:N0} đ): **Biên ròng {netMargin:0.0}%** ({netContrib:N0} đ/sp), **Hòa vốn {breakEven:N0} đ**, **Giá sàn {floorPrice:N0} đ** — **{verdict}**.",
            EntityCode: sku,
            Table: new CopilotTableData(
                Title: $"Thác Biên lợi nhuận {sku} ({channel})",
                Columns: ["Chỉ tiêu Waterfall", "Giá trị", "Diễn giải Guardrail"],
                Rows: rows),
            ExportLinks:
            [
                new("Xuất Excel Giá & Biên (.xlsx)", "xlsx", "/api/v1/export/pricing.xlsx"),
                new("In PDF Báo cáo Chính sách Giá", "pdf", "/api/v1/export/pricing.pdf")
            ]);
    }
}

public sealed class ListCompetitorDumpingAlertsTool(IServiceScopeFactory scopeFactory) : IVinaCopilotTool
{
    public string Name => "list_competitor_dumping_alerts";
    public string DisplayName => "Danh sách Cảnh báo Đối thủ Bán phá giá";
    public string Description => "Liệt kê các SKU bị đối thủ bán dưới giá sàn (CompetitorDumping), xung đột giá (PriceWarAlert) hoặc đã kích hoạt cầu chì bảo vệ biên.";
    public CopilotAccessMode AccessMode => CopilotAccessMode.ReadOnly;
    public IReadOnlyList<string> AllowedRoles => ["Admin", "PricingAdmin", "SystemAdmin", "PricingAnalyst", "Pricing Analyst", "SalesManager", "Sales Manager", "Sales", "Manager", "User"];
    public IReadOnlyList<VinaCopilotParameter> Parameters =>
    [
        new("channel", "string", "Kênh lọc (SHOPEE, TIKTOK, SHOWROOM)", false)
    ];
    public IReadOnlyList<string> VietnameseKeywords =>
        ["doi thu", "pha gia", "dumping", "price war", "price-war", "cau chi", "circuit breaker", "ppi", "canh bao gia"];

    public async Task<CopilotToolResult> ExecuteAsync(IReadOnlyDictionary<string, object?> arguments, CopilotActorContext actor, CancellationToken ct = default)
    {
        using var scope = PricingCopilotHelper.CreateTenantScope(scopeFactory, actor);
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var orgId = scope.ServiceProvider.GetRequiredService<ITenantContext>().OrgId;
        var channelFilter = PricingCopilotHelper.ExtractStringArg(arguments, "channel");

        var query = db.CompetitorPrices.AsNoTracking().Where(c => c.OrgId == orgId);
        if (!string.IsNullOrWhiteSpace(channelFilter))
            query = query.Where(c => c.CompetitorChannel == channelFilter.ToUpperInvariant());

        var alerts = (await query
            .Where(c => c.AlertStatus == "CompetitorDumping" || c.AlertStatus == "PriceWarAlert" || c.CircuitBreakerTriggered)
            .AsNoTracking()
            .ToListAsync(ct))
            .OrderByDescending(c => c.CircuitBreakerTriggered)
            .ThenByDescending(c => c.PriceGapPct)
            .Take(15)
            .ToList();

        if (alerts.Count == 0)
        {
            alerts = (await query.AsNoTracking().ToListAsync(ct)).OrderByDescending(c => c.PriceGapPct).Take(10).ToList();
        }

        var rows = alerts.Select(a => (IReadOnlyList<string>)new[]
        {
            a.ItemCode,
            $"{a.CompetitorName} ({a.CompetitorChannel})",
            a.EffectiveCompetitorPriceVnd.ToString("N0") + " đ",
            a.OurActivePriceVnd.ToString("N0") + " đ",
            a.FloorPriceVnd.ToString("N0") + " đ",
            $"PPI {a.PpiIndex:0.0} ({a.PriceGapPct:+0.0;-0.0;0}%)",
            a.CircuitBreakerTriggered ? $"{a.AlertStatus} [CẦU CHÌ ON]" : a.AlertStatus
        }).ToList();

        var dumpingCount = alerts.Count(a => a.AlertStatus == "CompetitorDumping");
        var cbCount = alerts.Count(a => a.CircuitBreakerTriggered);

        return new CopilotToolResult(
            Summary: $"Phát hiện **{alerts.Count} cảnh báo đối thủ** (trong đó **{dumpingCount} trường hợp CompetitorDumping** dưới giá sàn, **{cbCount} cầu chì Circuit Breaker** đang khóa tự động).",
            Table: new CopilotTableData(
                Title: "Cảnh báo Phá giá & Chỉ số PPI Đối thủ",
                Columns: ["SKU", "Đối thủ / Kênh", "Giá thực đối thủ", "Giá ta", "Giá sàn", "Chênh lệch", "Cảnh báo"],
                Rows: rows),
            ExportLinks:
            [
                new("Xuất Excel Đối chiếu Giá (.xlsx)", "xlsx", "/api/v1/export/pricing.xlsx"),
                new("In PDF Báo cáo Chính sách", "pdf", "/api/v1/export/pricing.pdf")
            ]);
    }
}

public sealed class CreateDealDeskOverrideDraftTool(IServiceScopeFactory scopeFactory) : IVinaCopilotTool
{
    public string Name => "create_deal_desk_override_draft";
    public string DisplayName => "Tạo Đề nghị Ngoại lệ Giá (Deal Desk)";
    public string Description => "Tạo phiếu đề nghị phê duyệt ngoại lệ giảm giá Deal Desk L1/L2 theo SKU, khách hàng B2B/Dealer và mức giá đề xuất (có Thẻ Xác Nhận).";
    public CopilotAccessMode AccessMode => CopilotAccessMode.Mutating;
    public IReadOnlyList<string> AllowedRoles => ["Admin", "PricingAdmin", "SystemAdmin", "PricingAnalyst", "Pricing Analyst", "SalesManager", "Sales Manager", "Sales", "Manager"];
    public IReadOnlyList<VinaCopilotParameter> Parameters =>
    [
        new("itemCode", "string", "Mã SKU đề nghị ngoại lệ", true),
        new("requestedPrice", "number", "Đơn giá đề nghị VND", true),
        new("customerName", "string", "Tên khách hàng / Doanh nghiệp", true),
        new("qty", "integer", "Số lượng đơn hàng", false),
        new("channel", "string", "Kênh bán (B2B, DEALER, SHOWROOM)", false),
        new("reasonCode", "string", "Lý do (COMPETITOR_MATCH, FLEET_VOLUME_DEAL...)", false)
    ];
    public IReadOnlyList<string> VietnameseKeywords =>
        ["deal desk", "ngoai le gia", "override", "xin giam gia", "de nghi giam gia", "tao phieu ngoai le", "tao deal desk"];

    public async Task<CopilotToolResult> ExecuteAsync(IReadOnlyDictionary<string, object?> arguments, CopilotActorContext actor, CancellationToken ct = default)
    {
        using var scope = PricingCopilotHelper.CreateTenantScope(scopeFactory, actor);
        var masterSvc = scope.ServiceProvider.GetRequiredService<MasterAndBiService>();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var orgId = scope.ServiceProvider.GetRequiredService<ITenantContext>().OrgId;

        var sku = PricingCopilotHelper.ExtractSkuCode(arguments, "QUA-TANG-B2B-SET");
        var channel = PricingCopilotHelper.ExtractChannel(arguments, "B2B");
        var tier = PricingCopilotHelper.ExtractTier(arguments, channel);
        var qty = PricingCopilotHelper.ExtractQty(arguments, 50);

        var pc = await db.ProductCosts.AsNoTracking().FirstOrDefaultAsync(c => c.OrgId == orgId && c.ItemCode == sku, ct);
        var activeListIds = await db.PriceLists.AsNoTracking()
            .Where(l => l.OrgId == orgId && l.Status == "Active")
            .Select(l => l.Id).ToListAsync(ct);
        var activePrices = await db.PriceItems.AsNoTracking()
            .Where(p => p.OrgId == orgId && activeListIds.Contains(p.PriceListId) && p.ItemCode == sku && p.Tier != "Floor-Guardrail")
            .Select(p => p.Price)
            .ToListAsync(ct);
        var stdPrice = activePrices.Count > 0 ? activePrices.Max() : ((pc?.LandedCostVnd ?? 300_000m) * 1.4m);

        var reqPrice = PricingCopilotHelper.ExtractMoneyVnd(arguments, "requestedPrice", "price", "customPrice")
            ?? Math.Round(stdPrice * 0.90m, 0);

        var customerName = PricingCopilotHelper.ExtractStringArg(arguments, "customerName", "customer")
            ?? "Khách hàng Doanh nghiệp (Copilot)";
        var reasonCode = PricingCopilotHelper.ExtractStringArg(arguments, "reasonCode") ?? "COMPETITOR_MATCH";
        var actorEmail = PricingCopilotHelper.BuildActorEmail(actor);

        var created = await masterSvc.CreateOverrideAsync(new PriceOverrideRequest
        {
            SourceApp = "PricingCopilot",
            CustomerName = customerName,
            CustomerTierCode = tier,
            ChannelCode = channel,
            ItemCode = sku,
            Qty = qty,
            StandardPriceVnd = stdPrice,
            RequestedPriceVnd = reqPrice,
            LandedCostSnapshotVnd = pc?.LandedCostVnd ?? Math.Round(stdPrice * 0.65m, 0),
            ReasonCode = reasonCode,
            CompetitorQuoteNote = PricingCopilotHelper.ExtractStringArg(arguments, "query")
        }, actorEmail);

        return new CopilotToolResult(
            Summary: $"Đã tạo phiếu Deal Desk **{created.OverrideCode}** cho **{created.CustomerName}** ({created.ItemCode} × {created.Qty}): Giá đề nghị **{created.RequestedPriceVnd:N0} đ** (Chuẩn {created.StandardPriceVnd:N0} đ · Margin dự kiến **{created.ProjectedNetMarginPct:0.0}%** · Trạng thái **{created.Status}**).",
            EntityCode: created.OverrideCode,
            Table: new CopilotTableData(
                Title: $"Phiếu Ngoại lệ Giá {created.OverrideCode}",
                Columns: ["Mã Phiếu", "SKU", "Khách hàng / Kênh", "SL", "Giá chuẩn", "Giá đề nghị", "Net Margin %", "Cấp duyệt"],
                Rows:
                [
                    [
                        created.OverrideCode,
                        created.ItemCode,
                        $"{created.CustomerName} ({created.ChannelCode})",
                        created.Qty.ToString(),
                        created.StandardPriceVnd.ToString("N0") + " đ",
                        created.RequestedPriceVnd.ToString("N0") + " đ",
                        created.ProjectedNetMarginPct.ToString("0.0") + "%",
                        created.Status
                    ]
                ]),
            ExportLinks:
            [
                new("Xuất Excel Deal Desk (.xlsx)", "xlsx", "/api/v1/export/pricing.xlsx"),
                new("In PDF Chính sách Giá", "pdf", "/api/v1/export/pricing.pdf")
            ]);
    }
}
