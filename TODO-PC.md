# TODO on Kacper's PC

Tasks that need Power BI Desktop or the local disk (D:\Rozne\Projects\FinancialReporting) and cannot be done in the cloud.

- [x] 2026-12-15 – phase 4 (Power BI) – PR #3 is merged, so point your PC copy of the report back at main: open `powerbi\ITCostForecast.pbip` in Power BI Desktop, Transform data > Manage parameters > `BaseUrl` = `https://raw.githubusercontent.com/reixkpuk/it-cost-forecast/main/data/` (instead of the `claude/project-thread-7uh431` branch URL), Close & Apply, Refresh, save. Check page 1 shows FY2027 outlook 335.2M with Forecast cycle FC-2026-11. Uses all `data/*.csv` read by `powerbi/ITCostForecast.SemanticModel/definition/expressions.tmdl`. Done 2026-12-15: BaseUrl now main/data/, refreshed, page 1 shows FY2027 outlook $335.2M for FC-2026-11, saved.
