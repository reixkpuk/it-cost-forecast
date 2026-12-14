/** Segmented control for the fiscal year of the executive pages. */
export function YearSwitch<Y extends number>({ years, year, setYear }: { years: readonly Y[]; year: Y; setYear: (y: Y) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Fiscal year">
      {years.map((y) => (
        <button key={y} type="button" className={y === year ? "on" : ""} aria-pressed={y === year} onClick={() => setYear(y)}>
          FY{y}
        </button>
      ))}
    </div>
  );
}
