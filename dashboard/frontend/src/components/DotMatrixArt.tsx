export function DotMatrixArt({ className = '' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 520 300"
      role="img"
      aria-label="A dot matrix diagram with a red anomaly crosshair"
    >
      <defs>
        <pattern
          id="dot-grid"
          width="12"
          height="12"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="1" cy="1" r="1" fill="currentColor" opacity=".18" />
        </pattern>
      </defs>
      <rect width="520" height="300" fill="url(#dot-grid)" />
      <g fill="none" stroke="currentColor" opacity=".55">
        <path d="M34 60h140M34 70h95M34 80h120M34 90h70" />
        <path d="M34 132h170M34 142h118M34 152h150M34 162h82" />
        <path d="M260 54h200M260 64h160M260 74h185M260 84h110" />
        <path d="M290 132h142M290 142h96M290 152h156M290 162h128" />
      </g>
      <g fill="currentColor" opacity=".42">
        <rect x="34" y="190" width="9" height="42" />
        <rect x="49" y="176" width="9" height="56" />
        <rect x="64" y="204" width="9" height="28" />
        <rect x="79" y="166" width="9" height="66" />
        <rect x="94" y="195" width="9" height="37" />
        <rect x="109" y="152" width="9" height="80" />
        <rect x="124" y="186" width="9" height="46" />
        <rect x="139" y="171" width="9" height="61" />
      </g>
      <g fill="none" stroke="currentColor" opacity=".28">
        <path d="M245 22v252M230 36h30M230 260h30" />
        <path d="M280 215h190v42H280zM294 227h18v18h-18zM327 227h18v18h-18zM360 227h18v18h-18z" />
      </g>
      <g
        className="dot-art-anomaly"
        fill="none"
        stroke="#F0384F"
        strokeWidth="2"
      >
        <path d="M410 88h38v38M410 126h38M410 88v38M448 88v38" />
        <path d="M429 78v68M400 107h58" />
      </g>
    </svg>
  )
}
