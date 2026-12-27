/** What a screener or judge should know before they recuse themselves. */
export function RecusalWarning({ hasScore, asScreener }: { hasScore: boolean; asScreener?: boolean }) {
  return (
    <div style={{ fontSize: 14, color: "#991b1b" }}>
      Before you confirm:
      <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>
        <li>
          You will not be able to score this team
          {hasScore && ", and the score you gave it is deleted, even if it was only a draft"}.
        </li>
        {asScreener && (
          <li>
            This also holds for the live final: as a judge you cannot score this team there, and
            any score you already gave it there is deleted too.
          </li>
        )}
        <li>Its deck closes to you, both as a screener and as a judge.</li>
        <li>The organizers see the reason you give.</li>
        <li>This cannot be undone.</li>
      </ul>
    </div>
  );
}
