using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;
using MiniPricing.Services;

namespace MiniPricing.Endpoints;

public static class Wave23Endpoints
{
    public static void MapWave23Endpoints(this WebApplication app)
    {
        static string Actor(ClaimsPrincipal u) =>
            u.FindFirst("email")?.Value ?? u.Identity?.Name ?? u.FindFirst("name")?.Value ?? "user";

        static decimal RoundByRule(decimal raw, string rule) => rule switch
        {
            "EndWith900" => Math.Max(900m, Math.Floor(raw / 1000m) * 1000m + 900m),
            "EndWith9000" => Math.Max(9000m, Math.Floor(raw / 10000m) * 10000m + 9000m),
            _ => Math.Round(raw / 1000m, 0) * 1000m
        };

        // =====================================================================
        // 1. MULTI-SCENARIO ELASTICITY SIMULATOR & PUSH TO DRAFT
        // =====================================================================
        app.MapPost("/api/v2/simulator/elasticity", async (ElasticityRequestDto dto, AppDbContext db, ITenantContext tc) =>
        {
            if (string.IsNullOrWhiteSpace(dto.ItemCode)) return Results.BadRequest(new { error = "Cần mã hàng hóa." });
            var itemCode = dto.ItemCode.Trim().ToUpperInvariant();
            var channelCode = string.IsNullOrWhiteSpace(dto.ChannelCode) ? "TIKTOK" : dto.ChannelCode.Trim().ToUpperInvariant();
            var pc = await db.ProductCosts.FirstOrDefaultAsync(c => c.OrgId == tc.OrgId && c.ItemCode == itemCode);
            if (pc == null) return Results.BadRequest(new { error = $"Không tìm thấy SKU {itemCode}" });

            var ch = await db.SalesChannelFees.FirstOrDefaultAsync(c => c.OrgId == tc.OrgId && c.ChannelCode == channelCode)
                ?? await db.SalesChannelFees.FirstOrDefaultAsync(c => c.OrgId == tc.OrgId);
            var guardrail = await db.MarginGuardrails
                .Where(g => g.OrgId == tc.OrgId && g.IsActive && (g.ChannelCode == null || g.ChannelCode == channelCode))
                .OrderByDescending(g => g.ScopeType == "SKU" && g.ScopeValue == itemCode)
                .ThenByDescending(g => g.ChannelCode == channelCode)
                .FirstOrDefaultAsync();

            var minFloorMargin = guardrail?.MinFloorMarginPct ?? 8m;
            var warningMargin = guardrail?.WarningMarginPct ?? 14m;

            decimal basePrice = dto.BasePriceVnd ?? 0m;
            if (basePrice <= 0m)
            {
                var activeIds = await db.PriceLists.AsNoTracking().Where(l => l.OrgId == tc.OrgId && l.Status == "Active").Select(l => l.Id).ToListAsync();
                basePrice = await db.PriceItems
                    .Where(i => i.OrgId == tc.OrgId && activeIds.Contains(i.PriceListId) && i.ItemCode == itemCode && i.Tier != "Floor-Guardrail")
                    .OrderBy(i => i.MinQty)
                    .Select(i => i.Price)
                    .FirstOrDefaultAsync();
            }
            if (basePrice <= 0m) basePrice = Math.Round(pc.LandedCostVnd * 1.45m, 0);

            var baseVol = Math.Max(1, dto.BaseUnitVolume);
            var elast = dto.PriceElasticityCoeff == 0 ? -1.4m : dto.PriceElasticityCoeff;
            var pctSteps = new[] { -15m, -10m, -5m, 0m, 5m, 10m, 15m };
            var feePct = ch == null ? 0m : ch.PlatformCommissionPct + ch.PaymentFeePct + ch.FreeshipXtraPct + ch.VoucherXtraPct + ch.AffiliateDefaultPct + ch.PlatformTaxWithholdingPct;
            var fixedFee = ch == null ? 0m : ch.PiShipFixedVnd + ch.PackagingCostVnd + ch.ExpectedReturnRtoPct / 100m * ch.ReturnLogisticsCostVnd;

            var curve = new List<object>();
            decimal bestProfit = decimal.MinValue;
            object? optimalPoint = null;

            foreach (var deltaPct in pctSteps)
            {
                var p = Math.Round(basePrice * (1m + deltaPct / 100m) / 1000m, 0) * 1000m;
                var projVol = Math.Max(1, (int)Math.Round(baseVol * (1m + elast * (deltaPct / 100m))));
                var preTax = Math.Round(p / (1m + pc.VatRatePct / 100m), 0);
                var unitFee = Math.Round(p * feePct / 100m + fixedFee, 0);
                var netContrib = preTax - unitFee - pc.LandedCostVnd;
                var netMarginPct = preTax > 0 ? Math.Round(netContrib / preTax * 100m, 2) : 0m;
                var rev = p * projVol;
                var profit = netContrib * projVol;
                var verdict = netMarginPct < minFloorMargin ? "BLOCK" : netMarginPct < warningMargin ? "WARNING" : "PASS";

                var row = new
                {
                    priceDeltaPct = deltaPct,
                    priceVnd = p,
                    projectedVolume = projVol,
                    projectedRevenueVnd = rev,
                    projectedProfitVnd = profit,
                    unitNetContribVnd = netContrib,
                    netMarginPct,
                    verdict
                };
                curve.Add(row);

                if (verdict != "BLOCK" && profit > bestProfit)
                {
                    bestProfit = profit;
                    optimalPoint = row;
                }
            }

            return Results.Ok(new
            {
                itemCode,
                skuName = pc.SkuName,
                channelCode,
                landedCostVnd = pc.LandedCostVnd,
                basePriceVnd = basePrice,
                baseUnitVolume = baseVol,
                elasticityCoeff = elast,
                minFloorMarginPct = minFloorMargin,
                optimalPoint,
                curve
            });
        }).RequireAuthorization();

        app.MapGet("/api/v2/simulator/scenarios", async (string? search, int? page, int? pageSize, AppDbContext db, ITenantContext tc) =>
        {
            var all = await db.PriceScenarios.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.CreatedAt).ToListAsync();
            if (!string.IsNullOrWhiteSpace(search))
            {
                var s = search.Trim();
                all = all.Where(x => x.ScenarioCode.Contains(s, StringComparison.OrdinalIgnoreCase)
                    || x.ScenarioName.Contains(s, StringComparison.OrdinalIgnoreCase)
                    || x.ItemCode.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
            }
            var ps = Math.Clamp(pageSize is > 0 ? pageSize.Value : 15, 1, 200);
            var totalPages = Math.Max(1, (int)Math.Ceiling(all.Count / (double)ps));
            var p = Math.Clamp(page is > 0 ? page.Value : 1, 1, totalPages);
            return Results.Ok(new { page = p, pageSize = ps, totalCount = all.Count, totalPages, items = all.Skip((p - 1) * ps).Take(ps).ToList() });
        }).RequireAuthorization();

        app.MapPost("/api/v2/simulator/scenarios", async (PriceScenario dto, AppDbContext db, ITenantContext tc, ClaimsPrincipal u) =>
        {
            if (string.IsNullOrWhiteSpace(dto.ScenarioName) || string.IsNullOrWhiteSpace(dto.ItemCode))
                return Results.BadRequest(new { error = "Cần Tên kịch bản và Mã SKU." });
            var entity = new PriceScenario
            {
                OrgId = tc.OrgId,
                ScenarioCode = string.IsNullOrWhiteSpace(dto.ScenarioCode) ? $"SCEN-{DateTime.UtcNow:MMddHHmm}-{Random.Shared.Next(10, 99)}" : dto.ScenarioCode.Trim().ToUpperInvariant(),
                ScenarioName = dto.ScenarioName.Trim(),
                ItemCode = dto.ItemCode.Trim().ToUpperInvariant(),
                ChannelCode = string.IsNullOrWhiteSpace(dto.ChannelCode) ? "TIKTOK" : dto.ChannelCode.Trim().ToUpperInvariant(),
                CustomerTierCode = string.IsNullOrWhiteSpace(dto.CustomerTierCode) ? "Default" : dto.CustomerTierCode.Trim(),
                Qty = Math.Max(1, dto.Qty),
                BasePriceVnd = dto.BasePriceVnd,
                BaseUnitVolume = Math.Max(1, dto.BaseUnitVolume),
                PriceElasticityCoeff = dto.PriceElasticityCoeff,
                SimulatedPriceVnd = dto.SimulatedPriceVnd,
                ProjectedVolume = Math.Max(1, dto.ProjectedVolume),
                ProjectedRevenueVnd = dto.ProjectedRevenueVnd,
                ProjectedGrossProfitVnd = dto.ProjectedGrossProfitVnd,
                NetMarginPct = dto.NetMarginPct,
                GuardrailVerdict = string.IsNullOrWhiteSpace(dto.GuardrailVerdict) ? "PASS" : dto.GuardrailVerdict,
                Note = dto.Note,
                CreatedBy = Actor(u),
                CreatedAt = DateTime.UtcNow
            };
            db.PriceScenarios.Add(entity);
            await db.SaveChangesAsync();
            return Results.Ok(entity);
        }).RequireAuthorization();

        app.MapPost("/api/v2/simulator/scenarios/{id:long}/push-to-draft", async (long id, AppDbContext db, ITenantContext tc, IPricingService pricingSvc, ClaimsPrincipal u) =>
        {
            var sc = await db.PriceScenarios.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Id == id);
            if (sc == null) return Results.NotFound(new { error = "Không tìm thấy kịch bản." });
            if (sc.GuardrailVerdict == "BLOCK")
                return Results.UnprocessableEntity(new { error = $"Kịch bản {sc.ScenarioCode} đang vi phạm Margin Floor Guardrail (BLOCK), không thể đẩy sang Draft." });

            var actor = Actor(u);
            var draftCode = $"PL-SIM-{sc.ChannelCode}";
            var existing = await db.PriceLists.AsNoTracking().FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == draftCode);
            try
            {
                if (existing == null || existing.Status != "Draft")
                {
                    if (existing != null)
                    {
                        draftCode = $"PL-SIM-{sc.ChannelCode}-{DateTime.UtcNow:yyyyMMddHHmmss}";
                        if (await db.PriceLists.AsNoTracking().AnyAsync(x => x.OrgId == tc.OrgId && x.Code == draftCode))
                            draftCode = $"{draftCode}-{Random.Shared.Next(100, 999)}";
                    }

                    await pricingSvc.CreateListAsync(new CreateListDto(
                        draftCode,
                        $"Bảng giá Dự thảo từ Mô phỏng ({sc.ChannelCode})",
                        DateTime.Today,
                        DateTime.Today.AddDays(30),
                        ListType: "Channel",
                        ChannelCode: sc.ChannelCode,
                        CustomerTierCode: sc.CustomerTierCode,
                        Notes: $"Tạo từ kịch bản {sc.ScenarioCode}"), actor);
                }

                var res = await pricingSvc.SetPriceAsync(draftCode, new SetPriceDto(
                    sc.ItemCode, sc.CustomerTierCode, sc.SimulatedPriceVnd, MinQty: sc.Qty, ConfirmExtremeVariance: true), actor);

                return Results.Ok(new { draftPriceListCode = draftCode, scenarioCode = sc.ScenarioCode, priceItem = res });
            }
            catch (InvalidOperationException ex)
            {
                return Results.Conflict(new { error = ex.Message });
            }
        }).RequireAuthorization();

        app.MapDelete("/api/v2/simulator/scenarios/{id:long}", async (long id, AppDbContext db, ITenantContext tc) =>
        {
            var sc = await db.PriceScenarios.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Id == id);
            if (sc == null) return Results.NotFound();
            db.PriceScenarios.Remove(sc);
            await db.SaveChangesAsync();
            return Results.Ok(new { ok = true });
        }).RequireAuthorization();

        app.MapGet("/api/v2/simulator/scenarios/export.xlsx", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var rows = (await db.PriceScenarios.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.CreatedAt).ToListAsync())
                .Select(s => new[] { s.ScenarioCode, s.ScenarioName, s.ItemCode, s.ChannelCode, $"{s.BasePriceVnd:N0}", $"{s.SimulatedPriceVnd:N0}", s.ProjectedVolume.ToString("N0"), $"{s.ProjectedGrossProfitVnd:N0}", $"{s.NetMarginPct:0.0}%", s.GuardrailVerdict }).ToList();
            var bytes = exp.BuildGenericExcel("KichBanMoPhong", new[] { "Mã KB", "Tên kịch bản", "SKU", "Kênh", "Giá gốc", "Giá mô phỏng", "SL dự kiến", "LN gộp dự kiến", "Biên LN%", "Guardrail" }, rows);
            return Results.File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"minipricing-scenarios-{DateTime.Now:yyyyMMdd}.xlsx");
        }).RequireAuthorization();

        app.MapGet("/api/v2/simulator/scenarios/export.pdf", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var list = await db.PriceScenarios.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.CreatedAt).ToListAsync();
            var cols = new (string, double, bool)[] { ("Mã KB", 1.2, false), ("Tên kịch bản", 2.4, false), ("SKU", 1.4, false), ("Kênh", 0.9, false), ("Giá mô phỏng", 1.2, true), ("SL", 0.7, true), ("LN dự kiến", 1.3, true), ("Biên%", 0.8, true), ("Guard", 0.8, false) };
            var rows = list.Select(s => new[] { s.ScenarioCode, s.ScenarioName, s.ItemCode, s.ChannelCode, $"{s.SimulatedPriceVnd:N0}đ", s.ProjectedVolume.ToString("N0"), $"{s.ProjectedGrossProfitVnd:N0}đ", $"{s.NetMarginPct:0.0}%", s.GuardrailVerdict }).ToList();
            var bytes = exp.BuildGenericPdf("DANH SÁCH KỊCH BẢN MÔ PHỎNG GIÁ & CO GIÃN CẦU", $"Tổng hợp {list.Count} kịch bản mô phỏng", cols, rows);
            return Results.File(bytes, "application/pdf", $"minipricing-scenarios-{DateTime.Now:yyyyMMdd}.pdf");
        }).RequireAuthorization();

        // =====================================================================
        // 2. AUTOMATED COMPETITOR REPRICING RULES + CIRCUIT BREAKER + OUTBOX
        // =====================================================================
        app.MapGet("/api/v2/repricing/rules", async (string? search, int? page, int? pageSize, AppDbContext db, ITenantContext tc) =>
        {
            var all = await db.DynamicPricingRules.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.Priority).ToListAsync();
            if (!string.IsNullOrWhiteSpace(search))
            {
                var s = search.Trim();
                all = all.Where(x => x.RuleCode.Contains(s, StringComparison.OrdinalIgnoreCase) || x.RuleName.Contains(s, StringComparison.OrdinalIgnoreCase) || x.TargetChannelCode.Contains(s, StringComparison.OrdinalIgnoreCase)).ToList();
            }
            var ps = Math.Clamp(pageSize is > 0 ? pageSize.Value : 15, 1, 200);
            var totalPages = Math.Max(1, (int)Math.Ceiling(all.Count / (double)ps));
            var p = Math.Clamp(page is > 0 ? page.Value : 1, 1, totalPages);
            return Results.Ok(new { page = p, pageSize = ps, totalCount = all.Count, totalPages, items = all.Skip((p - 1) * ps).Take(ps).ToList() });
        }).RequireAuthorization();

        app.MapPost("/api/v2/repricing/rules", async (DynamicPricingRule dto, AppDbContext db, ITenantContext tc) =>
        {
            if (string.IsNullOrWhiteSpace(dto.RuleCode) || string.IsNullOrWhiteSpace(dto.RuleName) || string.IsNullOrWhiteSpace(dto.TargetChannelCode))
                return Results.BadRequest(new { error = "Cần mã quy tắc, tên quy tắc và kênh áp dụng." });
            var code = dto.RuleCode.Trim().ToUpperInvariant();
            var existing = await db.DynamicPricingRules.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.RuleCode == code);
            if (existing == null)
            {
                dto.Id = 0; dto.OrgId = tc.OrgId; dto.RuleCode = code;
                dto.TargetChannelCode = dto.TargetChannelCode.Trim().ToUpperInvariant();
                dto.TargetCategoryCode = string.IsNullOrWhiteSpace(dto.TargetCategoryCode) ? "ALL" : dto.TargetCategoryCode.Trim().ToUpperInvariant();
                db.DynamicPricingRules.Add(dto);
                await db.SaveChangesAsync();
                return Results.Ok(dto);
            }
            existing.RuleName = dto.RuleName.Trim();
            existing.TargetChannelCode = dto.TargetChannelCode.Trim().ToUpperInvariant();
            existing.TargetCategoryCode = string.IsNullOrWhiteSpace(dto.TargetCategoryCode) ? "ALL" : dto.TargetCategoryCode.Trim().ToUpperInvariant();
            existing.FormulaType = dto.FormulaType;
            existing.FormulaParamPct = dto.FormulaParamPct;
            existing.FormulaFixedVnd = dto.FormulaFixedVnd;
            existing.RoundingRuleCode = dto.RoundingRuleCode;
            existing.MaxDailyChangePct = dto.MaxDailyChangePct;
            existing.MinFloorRespect = dto.MinFloorRespect;
            existing.Priority = dto.Priority;
            existing.IsActive = dto.IsActive;
            await db.SaveChangesAsync();
            return Results.Ok(existing);
        }).RequireAuthorization();

        app.MapDelete("/api/v2/repricing/rules/{ruleCode}", async (string ruleCode, AppDbContext db, ITenantContext tc) =>
        {
            var r = await db.DynamicPricingRules.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.RuleCode == ruleCode.ToUpperInvariant());
            if (r == null) return Results.NotFound();
            db.DynamicPricingRules.Remove(r);
            await db.SaveChangesAsync();
            return Results.Ok(new { ok = true });
        }).RequireAuthorization();

        app.MapPost("/api/v2/repricing/run", async (RunRepricingDto? dto, AppDbContext db, ITenantContext tc, IPricingService pricingSvc, ClaimsPrincipal u) =>
        {
            var actor = Actor(u);
            var applyToDraft = dto?.ApplyToDraft ?? true;
            var rules = await db.DynamicPricingRules.Where(x => x.OrgId == tc.OrgId && x.IsActive).OrderByDescending(x => x.Priority).ToListAsync();
            var competitors = await db.CompetitorPrices.AsNoTracking().Where(x => x.OrgId == tc.OrgId).ToListAsync();
            var costs = (await db.ProductCosts.AsNoTracking().Where(x => x.OrgId == tc.OrgId).ToListAsync()).ToDictionary(x => x.ItemCode, StringComparer.OrdinalIgnoreCase);
            var activeIds = await db.PriceLists.AsNoTracking().Where(l => l.OrgId == tc.OrgId && l.Status == "Active").Select(l => l.Id).ToListAsync();
            var activeItems = await db.PriceItems.AsNoTracking().Where(i => i.OrgId == tc.OrgId && activeIds.Contains(i.PriceListId) && i.Tier != "Floor-Guardrail").ToListAsync();

            string? draftCode = null;
            if (applyToDraft)
            {
                var existingAuto = await db.PriceLists.AsNoTracking()
                    .FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == "PL-REPRICE-AUTO");
                if (existingAuto != null && existingAuto.Status == "Draft")
                {
                    draftCode = existingAuto.Code;
                }
                else
                {
                    draftCode = existingAuto == null
                        ? "PL-REPRICE-AUTO"
                        : $"PL-REPRICE-AUTO-{DateTime.UtcNow:yyyyMMddHHmmss}";
                    if (existingAuto != null && await db.PriceLists.AsNoTracking().AnyAsync(x => x.OrgId == tc.OrgId && x.Code == draftCode))
                        draftCode = $"{draftCode}-{Random.Shared.Next(100, 999)}";

                    await pricingSvc.CreateListAsync(new CreateListDto(
                        draftCode,
                        existingAuto == null
                            ? "Bảng giá Đề xuất Repricing Tự động (An toàn Floor)"
                            : $"Bảng giá Đề xuất Repricing Tự động ({DateTime.UtcNow:dd/MM HH:mm})",
                        DateTime.Today,
                        DateTime.Today.AddDays(14),
                        ListType: "Channel",
                        Notes: "Sinh tự động bởi Dynamic Repricing Engine & Circuit Breaker"), actor);
                }
            }

            var proposals = new List<object>();
            var circuitTrippedCount = 0;
            var appliedCount = 0;

            foreach (var cp in competitors)
            {
                var rule = rules.FirstOrDefault(r => r.TargetChannelCode == cp.CompetitorChannel)
                    ?? rules.FirstOrDefault(r => r.TargetChannelCode == "ALL")
                    ?? rules.FirstOrDefault();
                if (rule == null) continue;

                costs.TryGetValue(cp.ItemCode, out var pc);
                var currentPrice = cp.OurActivePriceVnd;
                if (currentPrice <= 0)
                {
                    currentPrice = activeItems.Where(i => i.ItemCode == cp.ItemCode).Select(i => i.Price).FirstOrDefault();
                }
                if (currentPrice <= 0) continue;

                decimal rawTarget = rule.FormulaType switch
                {
                    "CompetitorUndercut" => cp.EffectiveCompetitorPriceVnd * (1m + rule.FormulaParamPct / 100m) + rule.FormulaFixedVnd,
                    "TargetMargin" or "Clearance" when pc != null => pc.LandedCostVnd / Math.Max(0.1m, 1m - rule.FormulaParamPct / 100m) * (1m + pc.VatRatePct / 100m),
                    _ => currentPrice
                };
                rawTarget = RoundByRule(rawTarget, rule.RoundingRuleCode);

                // Clamp daily variance
                var maxDelta = currentPrice * (rule.MaxDailyChangePct / 100m);
                var clamped = Math.Clamp(rawTarget, currentPrice - maxDelta, currentPrice + maxDelta);
                clamped = RoundByRule(clamped, rule.RoundingRuleCode);

                var circuitBreaker = rule.MinFloorRespect && clamped < cp.FloorPriceVnd;
                var proposedPrice = circuitBreaker ? cp.FloorPriceVnd : clamped;
                var action = circuitBreaker ? "CIRCUIT_BREAKER_HOLD_FLOOR" : proposedPrice == currentPrice ? "NO_CHANGE" : "REPRICE_PROPOSED";

                if (circuitBreaker) circuitTrippedCount++;
                rule.HitCount++;
                rule.LastExecutedAt = DateTime.UtcNow;

                if (applyToDraft && draftCode != null && !circuitBreaker && proposedPrice > 0 && proposedPrice != currentPrice)
                {
                    var tier = cp.CompetitorChannel switch { "TIKTOK" => "Retail-TikTok", "SHOPEE" => "Retail-Shopee", _ => "Default" };
                    await pricingSvc.SetPriceAsync(draftCode, new SetPriceDto(
                        cp.ItemCode,
                        tier,
                        proposedPrice,
                        UomCode: pc?.BaseUom ?? "CAI",
                        MinQty: 1,
                        PricingStrategy: "DynamicRepricing",
                        ConfirmExtremeVariance: true), actor);
                    appliedCount++;
                }

                proposals.Add(new
                {
                    cp.ItemCode,
                    cp.CompetitorChannel,
                    cp.CompetitorName,
                    ruleCode = rule.RuleCode,
                    currentPriceVnd = currentPrice,
                    competitorPriceVnd = cp.EffectiveCompetitorPriceVnd,
                    floorPriceVnd = cp.FloorPriceVnd,
                    rawTargetVnd = rawTarget,
                    proposedPriceVnd = proposedPrice,
                    circuitBreakerTripped = circuitBreaker,
                    action
                });
            }

            if (appliedCount > 0 && draftCode != null)
            {
                db.PriceSyncOutboxes.Add(new PriceSyncOutbox
                {
                    OrgId = tc.OrgId,
                    OutboxCode = $"OUT-{DateTime.UtcNow:MMddHHmm}-{Random.Shared.Next(100, 999)}",
                    EventType = "DynamicRepricingDraft",
                    PriceListCode = draftCode,
                    TargetApp = "DropshipOpsVN",
                    PayloadJson = JsonSerializer.Serialize(new { evaluated = proposals.Count, appliedToDraft = appliedCount, circuitTrippedCount }),
                    Status = "Queued",
                    RetryCount = 0,
                    CreatedAt = DateTime.UtcNow
                });
            }

            db.PriceAuditLogs.Add(new PriceAuditLog
            {
                OrgId = tc.OrgId,
                EntityName = "DynamicPricingRule",
                EntityId = "BATCH",
                PriceListCode = draftCode,
                Action = "RUN_DYNAMIC_REPRICING",
                ActorId = actor,
                ActorRole = "PricingEngine",
                Reason = $"Chạy Repricing: {proposals.Count} SKU đánh giá, {appliedCount} cập nhật Draft, {circuitTrippedCount} Circuit-Breaker bảo vệ giá sàn.",
                CreatedAt = DateTime.UtcNow
            });

            await db.SaveChangesAsync();

            return Results.Ok(new
            {
                evaluatedCount = proposals.Count,
                appliedToDraftCount = appliedCount,
                circuitTrippedCount,
                draftPriceListCode = draftCode,
                proposals
            });
        }).RequireAuthorization();

        app.MapGet("/api/v2/repricing/outbox", async (int? page, int? pageSize, AppDbContext db, ITenantContext tc) =>
        {
            var all = await db.PriceSyncOutboxes.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.CreatedAt).ToListAsync();
            var ps = Math.Clamp(pageSize is > 0 ? pageSize.Value : 15, 1, 200);
            var totalPages = Math.Max(1, (int)Math.Ceiling(all.Count / (double)ps));
            var p = Math.Clamp(page is > 0 ? page.Value : 1, 1, totalPages);
            return Results.Ok(new { page = p, pageSize = ps, totalCount = all.Count, totalPages, items = all.Skip((p - 1) * ps).Take(ps).ToList() });
        }).RequireAuthorization();

        app.MapPost("/api/v2/repricing/outbox/{id:long}/dispatch", async (long id, AppDbContext db, ITenantContext tc) =>
        {
            var ob = await db.PriceSyncOutboxes.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Id == id);
            if (ob == null) return Results.NotFound();
            ob.Status = "Acked";
            ob.DispatchedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(ob);
        }).RequireAuthorization();

        app.MapGet("/api/v2/repricing/export.xlsx", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var rules = await db.DynamicPricingRules.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.Priority).ToListAsync();
            var rows = rules.Select(r => new[] { r.RuleCode, r.RuleName, r.TargetChannelCode, r.FormulaType, $"{r.FormulaParamPct:0.0}% / {r.FormulaFixedVnd:N0}đ", r.RoundingRuleCode, $"{r.MaxDailyChangePct:0.0}%", r.MinFloorRespect ? "Bắt buộc" : "Tắt", r.HitCount.ToString(), r.IsActive ? "Active" : "Paused" }).ToList();
            var bytes = exp.BuildGenericExcel("DynamicRepricing", new[] { "Mã Rule", "Tên Rule", "Kênh", "Công thức", "Tham số", "Làm tròn", "Trần biến động/ngày", "Bảo vệ Floor", "Lượt kích hoạt", "Trạng thái" }, rows);
            return Results.File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"minipricing-repricing-{DateTime.Now:yyyyMMdd}.xlsx");
        }).RequireAuthorization();

        app.MapGet("/api/v2/repricing/export.pdf", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var rules = await db.DynamicPricingRules.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.Priority).ToListAsync();
            var cols = new (string, double, bool)[] { ("Mã Rule", 1.3, false), ("Tên quy tắc", 2.4, false), ("Kênh", 0.9, false), ("Công thức", 1.2, false), ("Tham số", 1.2, false), ("Làm tròn", 1.0, false), ("Trần/ngày", 0.9, true), ("Floor", 0.8, false) };
            var rows = rules.Select(r => new[] { r.RuleCode, r.RuleName, r.TargetChannelCode, r.FormulaType, $"{r.FormulaParamPct:0.0}% / {r.FormulaFixedVnd:N0}đ", r.RoundingRuleCode, $"{r.MaxDailyChangePct:0.0}%", r.MinFloorRespect ? "Bảo vệ" : "Không" }).ToList();
            var bytes = exp.BuildGenericPdf("QUY TẮC TÁI ĐỊNH GIÁ TỰ ĐỘNG & CẦU CHÌ BẢO VỆ", $"Tổng hợp {rules.Count} Dynamic Repricing Rules", cols, rows);
            return Results.File(bytes, "application/pdf", $"minipricing-repricing-{DateTime.Now:yyyyMMdd}.pdf");
        }).RequireAuthorization();

        // =====================================================================
        // 3. PRICELIST VERSION DIFF & BULK CSV/JSON IMPORT
        // =====================================================================
        app.MapGet("/api/v2/pricelists/diff", async (string baseCode, string targetCode, AppDbContext db, ITenantContext tc) =>
        {
            var bCode = baseCode.Trim().ToUpperInvariant();
            var tCode = targetCode.Trim().ToUpperInvariant();
            var bList = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == bCode);
            var tList = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == tCode);
            if (bList == null || tList == null) return Results.NotFound(new { error = "Không tìm thấy bảng giá gốc hoặc bảng giá đích để so sánh." });

            var bItems = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == tc.OrgId && x.PriceListId == bList.Id && x.Tier != "Floor-Guardrail").ToListAsync();
            var tItems = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == tc.OrgId && x.PriceListId == tList.Id && x.Tier != "Floor-Guardrail").ToListAsync();

            var keys = bItems.Select(x => (x.ItemCode, x.Tier)).Concat(tItems.Select(x => (x.ItemCode, x.Tier))).Distinct().OrderBy(k => k.ItemCode).ThenBy(k => k.Tier);
            var rows = new List<object>();
            foreach (var k in keys)
            {
                var bi = bItems.FirstOrDefault(x => x.ItemCode == k.ItemCode && x.Tier == k.Tier);
                var ti = tItems.FirstOrDefault(x => x.ItemCode == k.ItemCode && x.Tier == k.Tier);
                var oldP = bi?.Price;
                var newP = ti?.Price;
                decimal? deltaVnd = oldP.HasValue && newP.HasValue ? newP.Value - oldP.Value : null;
                decimal? deltaPct = oldP.HasValue && oldP.Value > 0 && newP.HasValue ? Math.Round((newP.Value - oldP.Value) / oldP.Value * 100m, 2) : null;
                var changeType = bi == null ? "ADDED" : ti == null ? "REMOVED" : deltaVnd == 0 ? "UNCHANGED" : Math.Abs(deltaPct ?? 0m) >= 25m ? "EXTREME_VARIANCE" : "CHANGED";
                rows.Add(new
                {
                    itemCode = k.ItemCode,
                    tier = k.Tier,
                    basePriceVnd = oldP,
                    targetPriceVnd = newP,
                    deltaVnd,
                    deltaPct,
                    targetMarginPct = ti?.NetMarginPct,
                    guardrailStatus = ti?.GuardrailStatus ?? bi?.GuardrailStatus ?? "Unknown",
                    changeType
                });
            }
            return Results.Ok(new { baseCode = bCode, targetCode = tCode, total = rows.Count, items = rows });
        }).RequireAuthorization();

        app.MapGet("/api/v2/pricelists/diff/export.xlsx", async (string baseCode, string targetCode, AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var bList = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == baseCode.Trim().ToUpperInvariant());
            var tList = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == targetCode.Trim().ToUpperInvariant());
            if (bList == null || tList == null) return Results.NotFound();
            var bItems = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == tc.OrgId && x.PriceListId == bList.Id && x.Tier != "Floor-Guardrail").ToListAsync();
            var tItems = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == tc.OrgId && x.PriceListId == tList.Id && x.Tier != "Floor-Guardrail").ToListAsync();
            var keys = bItems.Select(x => (x.ItemCode, x.Tier)).Concat(tItems.Select(x => (x.ItemCode, x.Tier))).Distinct().OrderBy(k => k.ItemCode).ThenBy(k => k.Tier);
            var rows = keys.Select(k =>
            {
                var bi = bItems.FirstOrDefault(x => x.ItemCode == k.ItemCode && x.Tier == k.Tier);
                var ti = tItems.FirstOrDefault(x => x.ItemCode == k.ItemCode && x.Tier == k.Tier);
                var dp = bi != null && bi.Price > 0 && ti != null ? $"{Math.Round((ti.Price - bi.Price) / bi.Price * 100m, 1):0.0}%" : "-";
                return new[] { k.ItemCode, k.Tier, bi?.Price.ToString("N0") ?? "-", ti?.Price.ToString("N0") ?? "-", dp, ti?.GuardrailStatus ?? "-" };
            }).ToList();
            var bytes = exp.BuildGenericExcel("VersionDiff", new[] { "SKU", "Tier", $"Giá {bList.Code}", $"Giá {tList.Code}", "Chênh lệch %", "Guardrail" }, rows);
            return Results.File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"minipricing-diff-{bList.Code}-vs-{tList.Code}.xlsx");
        }).RequireAuthorization();

        app.MapGet("/api/v2/pricelists/diff/export.pdf", async (string baseCode, string targetCode, AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var bList = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == baseCode.Trim().ToUpperInvariant());
            var tList = await db.PriceLists.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.Code == targetCode.Trim().ToUpperInvariant());
            if (bList == null || tList == null) return Results.NotFound();
            var bItems = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == tc.OrgId && x.PriceListId == bList.Id && x.Tier != "Floor-Guardrail").ToListAsync();
            var tItems = await db.PriceItems.AsNoTracking().Where(x => x.OrgId == tc.OrgId && x.PriceListId == tList.Id && x.Tier != "Floor-Guardrail").ToListAsync();
            var keys = bItems.Select(x => (x.ItemCode, x.Tier)).Concat(tItems.Select(x => (x.ItemCode, x.Tier))).Distinct().OrderBy(k => k.ItemCode).ThenBy(k => k.Tier);
            var cols = new (string, double, bool)[] { ("SKU", 1.8, false), ("Tier", 1.3, false), (bList.Code, 1.3, true), (tList.Code, 1.3, true), ("Delta %", 1.0, true), ("Guardrail", 1.1, false) };
            var rows = keys.Select(k =>
            {
                var bi = bItems.FirstOrDefault(x => x.ItemCode == k.ItemCode && x.Tier == k.Tier);
                var ti = tItems.FirstOrDefault(x => x.ItemCode == k.ItemCode && x.Tier == k.Tier);
                var dp = bi != null && bi.Price > 0 && ti != null ? $"{Math.Round((ti.Price - bi.Price) / bi.Price * 100m, 1):0.0}%" : "-";
                return new[] { k.ItemCode, k.Tier, bi?.Price.ToString("N0") ?? "-", ti?.Price.ToString("N0") ?? "-", dp, ti?.GuardrailStatus ?? "-" };
            }).ToList();
            var bytes = exp.BuildGenericPdf($"SO SÁNH PHIÊN BẢN BẢNG GIÁ: {bList.Code} vs {tList.Code}", $"Tổng hợp {rows.Count} dòng giá đối chiếu", cols, rows);
            return Results.File(bytes, "application/pdf", $"minipricing-diff-{bList.Code}-vs-{tList.Code}.pdf");
        }).RequireAuthorization();

        app.MapPost("/api/v2/pricelists/{code}/bulk-import", async (string code, BulkImportDto dto, IPricingService svc, ClaimsPrincipal u) =>
        {
            var rows = dto.Rows ?? new List<BulkImportRowDto>();
            if (!string.IsNullOrWhiteSpace(dto.CsvText))
            {
                var lines = dto.CsvText.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                foreach (var rawLine in lines)
                {
                    var line = rawLine.Trim();
                    if (string.IsNullOrWhiteSpace(line) || line.StartsWith("ItemCode", StringComparison.OrdinalIgnoreCase) || line.StartsWith("#")) continue;
                    var parts = line.Split(new[] { ',', ';', '\t' }, StringSplitOptions.TrimEntries);
                    if (parts.Length < 2) continue;
                    var priceText = (parts.Length >= 3 ? parts[2] : parts[1]).Replace("_", "");
                    if (!decimal.TryParse(priceText, out var pVal)) continue;
                    var itemCode = parts[0];
                    var tier = parts.Length >= 3 ? parts[1] : "Default";
                    rows.Add(new BulkImportRowDto(itemCode, tier, pVal, parts.Length >= 4 ? parts[3] : null, parts.Length >= 5 && int.TryParse(parts[4], out var mq) ? mq : 1));
                }
            }
            if (rows.Count == 0) return Results.BadRequest(new { error = "Không có dòng dữ liệu CSV/JSON hợp lệ để import." });

            var actor = Actor(u);
            var okCount = 0;
            var errors = new List<object>();
            foreach (var r in rows)
            {
                try
                {
                    await svc.SetPriceAsync(code, new SetPriceDto(r.ItemCode, r.Tier, r.Price, r.UomCode, r.MinQty <= 0 ? 1 : r.MinQty, null, "Fixed", 0m, dto.ConfirmExtremeVariance), actor);
                    okCount++;
                }
                catch (Exception ex)
                {
                    errors.Add(new { r.ItemCode, r.Tier, error = ex.Message });
                }
            }
            return Results.Ok(new { priceListCode = code.ToUpperInvariant(), imported = okCount, failed = errors.Count, errors });
        }).RequireAuthorization();

        // =====================================================================
        // 4. DEAL DESK SLA ESCALATION & APPROVAL MATRIX
        // =====================================================================
        app.MapGet("/api/v2/approval-matrix", async (AppDbContext db, ITenantContext tc) =>
        {
            var list = await db.ApprovalMatrixRules.AsNoTracking().Where(x => x.OrgId == tc.OrgId).ToListAsync();
            return Results.Ok(list.OrderBy(x => x.MinMarginPct).ToList());
        }).RequireAuthorization();

        app.MapPost("/api/v2/approval-matrix", async (ApprovalMatrixRule dto, AppDbContext db, ITenantContext tc) =>
        {
            var code = dto.MatrixCode.Trim().ToUpperInvariant();
            if (string.IsNullOrWhiteSpace(code)) return Results.BadRequest(new { error = "Cần MatrixCode." });
            var existing = await db.ApprovalMatrixRules.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.MatrixCode == code);
            if (existing == null)
            {
                dto.Id = 0; dto.OrgId = tc.OrgId; dto.MatrixCode = code;
                db.ApprovalMatrixRules.Add(dto);
                await db.SaveChangesAsync();
                return Results.Ok(dto);
            }
            existing.ScopeChannel = dto.ScopeChannel;
            existing.MinMarginPct = dto.MinMarginPct;
            existing.MaxMarginPct = dto.MaxMarginPct;
            existing.MaxDiscountPct = dto.MaxDiscountPct;
            existing.RequiredLevel = dto.RequiredLevel;
            existing.SlaHours = dto.SlaHours;
            existing.AutoEscalateToLevel = dto.AutoEscalateToLevel;
            existing.IsActive = dto.IsActive;
            await db.SaveChangesAsync();
            return Results.Ok(existing);
        }).RequireAuthorization();

        app.MapDelete("/api/v2/approval-matrix/{matrixCode}", async (string matrixCode, AppDbContext db, ITenantContext tc) =>
        {
            var m = await db.ApprovalMatrixRules.FirstOrDefaultAsync(x => x.OrgId == tc.OrgId && x.MatrixCode == matrixCode.ToUpperInvariant());
            if (m == null) return Results.NotFound();
            db.ApprovalMatrixRules.Remove(m);
            await db.SaveChangesAsync();
            return Results.Ok(new { ok = true });
        }).RequireAuthorization();

        app.MapPost("/api/v2/overrides/escalate-sla", async (AppDbContext db, ITenantContext tc, ClaimsPrincipal u) =>
        {
            var now = DateTime.UtcNow;
            var actor = Actor(u);
            var overdue = await db.PriceOverrideRequests
                .Where(o => o.OrgId == tc.OrgId && (o.Status == "PendingL1" || o.Status == "PendingL2") && o.SlaDeadlineAt < now)
                .ToListAsync();
            var escalatedCodes = new List<string>();
            foreach (var ov in overdue)
            {
                if (ov.Status == "PendingL1")
                {
                    ov.Status = "PendingL2";
                    ov.SlaDeadlineAt = now.AddHours(8);
                    ov.DecisionNote = $"[SLA Escalated bởi {actor}] Quá hạn L1 -> lên L2 CFO";
                    escalatedCodes.Add(ov.OverrideCode);
                }
                else if (ov.Status == "PendingL2" && ov.SlaDeadlineAt < now.AddHours(-24))
                {
                    ov.Status = "Expired";
                    ov.DecidedAt = now;
                    ov.DecisionNote = $"[SLA Expired] Quá hạn L2 >24h";
                    escalatedCodes.Add(ov.OverrideCode);
                }
            }
            if (escalatedCodes.Count > 0)
            {
                db.PriceAuditLogs.Add(new PriceAuditLog
                {
                    OrgId = tc.OrgId,
                    EntityName = "PriceOverrideRequest",
                    EntityId = string.Join(",", escalatedCodes),
                    Action = "MANUAL_SLA_ESCALATION",
                    ActorId = actor,
                    ActorRole = "PricingAdmin",
                    Reason = $"Leo thang SLA Deal Desk cho {escalatedCodes.Count} đề nghị quá hạn",
                    CreatedAt = now
                });
                await db.SaveChangesAsync();
            }
            return Results.Ok(new { checkedOverdue = overdue.Count, escalatedCount = escalatedCodes.Count, escalatedCodes });
        }).RequireAuthorization();

        app.MapGet("/api/v2/overrides/export.xlsx", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var list = await db.PriceOverrideRequests.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.CreatedAt).ToListAsync();
            var rows = list.Select(o => new[] { o.OverrideCode, o.CustomerName, o.ItemCode, o.Qty.ToString(), $"{o.StandardPriceVnd:N0}", $"{o.RequestedPriceVnd:N0}", $"{o.ProjectedNetMarginPct:0.0}%", o.BreachSeverity, o.Status, o.OverrideToken ?? "-" }).ToList();
            var bytes = exp.BuildGenericExcel("DealDeskOverrides", new[] { "Mã Deal", "Khách hàng", "SKU", "SL", "Giá chuẩn", "Giá xin duyệt", "Biên%", "Mức độ", "Trạng thái", "Token" }, rows);
            return Results.File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"minipricing-dealdesk-{DateTime.Now:yyyyMMdd}.xlsx");
        }).RequireAuthorization();

        app.MapGet("/api/v2/overrides/export.pdf", async (AppDbContext db, ITenantContext tc, ExportService exp) =>
        {
            var list = await db.PriceOverrideRequests.AsNoTracking().Where(x => x.OrgId == tc.OrgId).OrderByDescending(x => x.CreatedAt).ToListAsync();
            var cols = new (string, double, bool)[] { ("Mã Deal", 1.2, false), ("Khách hàng", 2.1, false), ("SKU", 1.3, false), ("SL", 0.5, true), ("Giá chuẩn", 1.1, true), ("Giá duyệt", 1.1, true), ("Biên%", 0.8, true), ("Trạng thái", 1.1, false), ("Token", 1.2, false) };
            var rows = list.Select(o => new[] { o.OverrideCode, o.CustomerName, o.ItemCode, o.Qty.ToString(), $"{o.StandardPriceVnd:N0}", $"{o.RequestedPriceVnd:N0}", $"{o.ProjectedNetMarginPct:0.0}%", o.Status, o.OverrideToken ?? "-" }).ToList();
            var bytes = exp.BuildGenericPdf("DANH SÁCH ĐỀ NGHỊ NGOẠI LỆ GIÁ (DEAL DESK & SLA)", $"Tổng hợp {list.Count} hồ sơ Deal Desk", cols, rows);
            return Results.File(bytes, "application/pdf", $"minipricing-dealdesk-{DateTime.Now:yyyyMMdd}.pdf");
        }).RequireAuthorization();
    }
}

public record ElasticityRequestDto(string ItemCode, string? ChannelCode, int BaseUnitVolume = 200, decimal PriceElasticityCoeff = -1.4m, decimal? BasePriceVnd = null);
public record RunRepricingDto(bool ApplyToDraft = true);
public record BulkImportRowDto(string ItemCode, string? Tier, decimal Price, string? UomCode = null, int MinQty = 1);
public record BulkImportDto(string? CsvText = null, List<BulkImportRowDto>? Rows = null, bool ConfirmExtremeVariance = false);
