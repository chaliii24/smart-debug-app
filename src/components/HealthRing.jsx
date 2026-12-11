export function HealthRing({ score, size = 108 }) {
  const tone = score >= 85 ? 'good' : score >= 60 ? 'fair' : 'poor';
  return (
    <div
      className={`health-ring health-${tone}`}
      style={{
        width: size,
        height: size,
        background: `conic-gradient(var(--health-color) ${score * 3.6}deg, rgba(255,255,255,0.06) ${score * 3.6}deg)`,
      }}
      role="img"
      aria-label={`Project health score ${score} out of 100`}
    >
      <div className="health-ring-inner">
        <strong>{score}</strong>
        <span>health</span>
      </div>
    </div>
  );
}
