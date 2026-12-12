import styles from "../landing.module.css";

/**
 * Crisp vector isometric illustration matching the "THE FUNDFLOX WAY" hero card.
 */
export default function HeroIllustration() {
  return (
    <div className={styles.heroVisualCard}>
      <div className={styles.heroVisualOverlay}>
        <p className={styles.heroVisualTitle}>THE FUNDFLOX WAY</p>
        <p className={styles.heroVisualSubtitle}>From sales to safe to spend</p>
      </div>

      <svg
        className={styles.heroSvg}
        viewBox="0 0 640 560"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="Isometric illustration showing daily sales flowing into bills, profit reserve, and safe to spend"
      >
        <defs>
          <linearGradient id="bgGlow" x1="120" y1="80" x2="560" y2="500" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#eef4ef" />
            <stop offset="100%" stopColor="#e5ede7" />
          </linearGradient>
          <linearGradient id="platformTop" x1="210" y1="240" x2="510" y2="410" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#eef2ef" />
          </linearGradient>
          <linearGradient id="platformLeft" x1="160" y1="360" x2="355" y2="490" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#d8e0da" />
            <stop offset="100%" stopColor="#c5d0c9" />
          </linearGradient>
          <linearGradient id="platformRight" x1="355" y1="490" x2="545" y2="365" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#b8c6be" />
            <stop offset="100%" stopColor="#aab9b0" />
          </linearGradient>
          <linearGradient id="cashStream" x1="110" y1="470" x2="330" y2="335" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3ad3a4" stopOpacity="0.88" />
            <stop offset="55%" stopColor="#26b88e" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#167c5c" stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="streamGlow" x1="100" y1="485" x2="340" y2="330" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#72f0c8" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#2ac496" stopOpacity="0.05" />
          </linearGradient>
          <linearGradient id="cubeTop" x1="315" y1="220" x2="405" y2="275" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#d9f4ea" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#9edcc6" stopOpacity="0.85" />
          </linearGradient>
          <linearGradient id="cubeLeft" x1="295" y1="255" x2="355" y2="355" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#73c7aa" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#2f8f70" stopOpacity="0.85" />
          </linearGradient>
          <linearGradient id="cubeRight" x1="355" y1="255" x2="420" y2="355" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#43a684" stopOpacity="0.75" />
            <stop offset="100%" stopColor="#185d46" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient id="screenCard" x1="320" y1="40" x2="540" y2="230" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#f5f9f6" />
          </linearGradient>
          <linearGradient id="vaultBody" x1="435" y1="385" x2="540" y2="485" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#25483b" />
            <stop offset="100%" stopColor="#112920" />
          </linearGradient>
          <filter id="softShadow" x="-15%" y="-15%" width="130%" height="130%">
            <feDropShadow dx="0" dy="14" stdDeviation="14" floodColor="#133427" floodOpacity="0.12" />
          </filter>
          <filter id="cardShadow" x="-15%" y="-15%" width="130%" height="130%">
            <feDropShadow dx="0" dy="12" stdDeviation="12" floodColor="#133427" floodOpacity="0.14" />
          </filter>
        </defs>

        {/* Subtle geometric contour rings */}
        <circle cx="430" cy="240" r="240" stroke="#dfe7e1" strokeWidth="1" strokeDasharray="4 6" />
        <circle cx="430" cy="240" r="185" stroke="#e2eae4" strokeWidth="1" />
        <path d="M55 210 Q 220 140 380 230 T 620 190" stroke="#e1e8e3" strokeWidth="1.2" fill="none" />
        <path d="M25 460 Q 240 360 440 430 T 630 390" stroke="#e1e8e3" strokeWidth="1.2" fill="none" />

        {/* Main isometric raised base platform */}
        <g filter="url(#softShadow)">
          <polygon points="355,212 548,323 355,435 162,323" fill="url(#platformTop)" stroke="#dce4de" strokeWidth="1.5" />
          <polygon points="162,323 355,435 355,470 162,358" fill="url(#platformLeft)" />
          <polygon points="355,435 548,323 548,358 355,470" fill="url(#platformRight)" />
          {/* Inner recessed pad */}
          <polygon points="355,232 515,324 355,416 195,324" fill="#f7faf8" stroke="#e2eae4" strokeWidth="1" />
        </g>

        {/* Secondary rear/side isometric server/ledger blocks */}
        <g transform="translate(0,-4)">
          {/* Tall rear block */}
          <polygon points="330,192 365,172 400,192 365,212" fill="#e6ede8" />
          <polygon points="330,192 365,212 365,256 330,236" fill="#cdd7d0" />
          <polygon points="365,212 400,192 400,236 365,256" fill="#b7c5bc" />

          {/* Left mini dome/node */}
          <ellipse cx="242" cy="316" rx="28" ry="16" fill="#dbe5de" />
          <path d="M214 316 C214 294 270 294 270 316" fill="#e6f5ee" fillOpacity="0.85" stroke="#b6dac8" strokeWidth="1.2" />
          <rect x="234" y="302" width="16" height="10" rx="2" fill="#23936e" />

          {/* Right mini block */}
          <polygon points="448,305 480,287 512,305 480,323" fill="#ffffff" stroke="#d5dfd8" />
          <polygon points="448,305 480,323 480,348 448,330" fill="#d7e1da" />
          <polygon points="480,323 512,305 512,330 480,348" fill="#c1cec6" />
        </g>

        {/* Glowing CASH FLOW ramp from bottom-left shop to center hub */}
        <g>
          {/* Ambient glow under stream */}
          <polygon points="105,468 292,358 328,378 140,488" fill="url(#streamGlow)" />
          {/* Ramp base */}
          <polygon points="118,455 294,352 325,370 149,473" fill="url(#cashStream)" stroke="#8bf3d2" strokeWidth="1.2" />
          {/* Ramp side edge */}
          <polygon points="118,455 149,473 149,484 118,466" fill="#146c50" />
          <polygon points="149,473 325,370 325,381 149,484" fill="#0f543e" />
          {/* Flowing highlight stripes */}
          <line x1="158" y1="444" x2="274" y2="376" stroke="#b4ffe5" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="10 12" />
          <text
            x="208"
            y="432"
            transform="rotate(-30 208 432)"
            fill="#ffffff"
            fontSize="11"
            fontWeight="700"
            letterSpacing="1.8"
            fontFamily="sans-serif"
          >
            CASH FLOW
          </text>
        </g>

        {/* Small shop / storefront on bottom-left */}
        <g filter="url(#softShadow)">
          {/* Base pad */}
          <polygon points="75,442 135,408 195,442 135,476" fill="#eef3ef" stroke="#d4ded7" />
          {/* Shop body */}
          <polygon points="92,404 135,380 178,404 135,428" fill="#ffffff" />
          <polygon points="92,404 135,428 135,456 92,432" fill="#e5ede7" />
          <polygon points="135,428 178,404 178,432 135,456" fill="#cedad2" />
          {/* Striped green & cream awning */}
          <polygon points="88,402 135,375 182,402 135,420" fill="#186d4f" />
          <polygon points="98,396 116,386 146,415 128,425" fill="#d9f0e3" />
          <polygon points="122,382 135,375 166,408 153,415" fill="#d9f0e3" />
          {/* Counter window */}
          <polygon points="103,418 128,432 128,447 103,433" fill="#23513f" />
        </g>

        {/* Stylized tiny shopkeeper & customers */}
        <g>
          {/* Customer 1 near shop */}
          <ellipse cx="64" cy="462" rx="8" ry="4" fill="#c7d3cb" />
          <rect x="60" y="437" width="8" height="22" rx="4" fill="#1d5b44" />
          <circle cx="64" cy="431" r="5" fill="#d8a27c" />

          {/* Customer 2 paying */}
          <ellipse cx="96" cy="482" rx="8" ry="4" fill="#c7d3cb" />
          <rect x="92" y="457" width="8" height="22" rx="4" fill="#e39a2d" />
          <circle cx="96" cy="451" r="5" fill="#7c5036" />

          {/* Vendor inside/beside shop */}
          <ellipse cx="176" cy="468" rx="8" ry="4" fill="#c7d3cb" />
          <rect x="172" y="443" width="8" height="22" rx="4" fill="#174937" />
          <circle cx="176" cy="437" r="5" fill="#eab691" />
        </g>

        {/* Floating green banknotes & coins along the stream */}
        <g>
          <g transform="translate(152, 412) rotate(-25)">
            <rect width="26" height="14" rx="2.5" fill="#32b587" stroke="#ffffff" strokeWidth="1" />
            <circle cx="13" cy="7" r="3.5" fill="#b9f5df" />
          </g>
          <g transform="translate(212, 376) rotate(-22)">
            <rect width="28" height="15" rx="2.5" fill="#219c71" stroke="#ffffff" strokeWidth="1" />
            <circle cx="14" cy="7.5" r="3.5" fill="#b9f5df" />
          </g>
          <g transform="translate(256, 336) rotate(-18)">
            <rect width="26" height="14" rx="2.5" fill="#3dc999" stroke="#ffffff" strokeWidth="1" />
            <circle cx="13" cy="7" r="3.5" fill="#d8fff0" />
          </g>
          <circle cx="192" cy="408" r="6" fill="#e8a944" stroke="#fff3d6" strokeWidth="1.2" />
          <circle cx="242" cy="368" r="5.5" fill="#e8a944" stroke="#fff3d6" strokeWidth="1.2" />
          <circle cx="282" cy="356" r="5" fill="#46cf9e" stroke="#e2fff4" strokeWidth="1.2" />
        </g>

        {/* Central glass processing cube / Fundflox engine */}
        <g filter="url(#softShadow)">
          {/* Outer isometric glass cube */}
          <polygon points="355,228 418,264 355,300 292,264" fill="url(#cubeTop)" stroke="#ffffff" strokeWidth="1.5" />
          <polygon points="292,264 355,300 355,370 292,334" fill="url(#cubeLeft)" stroke="#a8e8d1" strokeWidth="1.2" />
          <polygon points="355,300 418,264 418,334 355,370" fill="url(#cubeRight)" stroke="#88d7bc" strokeWidth="1.2" />
          {/* Inner glowing core */}
          <polygon points="355,256 388,275 355,294 322,275" fill="#b9fce5" fillOpacity="0.85" />
          <polygon points="322,275 355,294 355,334 322,315" fill="#2cc293" fillOpacity="0.85" />
          <polygon points="355,294 388,275 388,315 355,334" fill="#17785a" fillOpacity="0.9" />
          {/* Glowing top cap lines */}
          <path d="M355 245 L355 228 M332 258 L314 248 M378 258 L396 248" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
        </g>

        {/* Connection beam from hub up to floating Today's money plan screen */}
        <path
          d="M355 228 L355 182 L410 152"
          stroke="#2db98d"
          strokeWidth="2.5"
          strokeDasharray="5 5"
          strokeLinecap="round"
        />
        <circle cx="355" cy="228" r="4" fill="#3be0ac" />

        {/* Angled floating "Today's money plan" dashboard card (top-right) */}
        <g filter="url(#cardShadow)" transform="matrix(0.92, 0.24, 0, 0.94, 315, 22)">
          <rect x="0" y="0" width="236" height="168" rx="14" fill="url(#screenCard)" stroke="#d2ded6" strokeWidth="1.5" />
          {/* Top header bar */}
          <text x="18" y="28" fill="#133a2c" fontSize="13" fontWeight="700" fontFamily="Georgia, serif">
            Today&apos;s money plan
          </text>
          <rect x="168" y="15" width="52" height="16" rx="8" fill="#dcf2e5" />
          <text x="194" y="26" textAnchor="middle" fill="#1c6b4e" fontSize="7.5" fontWeight="700" fontFamily="sans-serif">
            LIVE SYNC
          </text>
          <line x1="18" y1="39" x2="218" y2="39" stroke="#e8efe9" strokeWidth="1" />

          {/* Row 1 */}
          <text x="18" y="57" fill="#526259" fontSize="9.5" fontWeight="600" fontFamily="sans-serif">Total Sales</text>
          <text x="218" y="57" textAnchor="end" fill="#133a2c" fontSize="10" fontWeight="700" fontFamily="sans-serif">$4,800</text>
          <rect x="18" y="64" width="200" height="6" rx="3" fill="#eaf1ec" />
          <rect x="18" y="64" width="166" height="6" rx="3" fill="#239e73" />

          {/* Row 2 */}
          <text x="18" y="88" fill="#526259" fontSize="9.5" fontWeight="600" fontFamily="sans-serif">Upcoming Bills</text>
          <text x="218" y="88" textAnchor="end" fill="#c77d24" fontSize="9.5" fontWeight="700" fontFamily="sans-serif">100% Covered</text>
          <rect x="18" y="95" width="200" height="6" rx="3" fill="#eaf1ec" />
          <rect x="18" y="95" width="132" height="6" rx="3" fill="#e59d3a" />

          {/* Row 3 */}
          <text x="18" y="119" fill="#526259" fontSize="9.5" fontWeight="600" fontFamily="sans-serif">Profit Reserve</text>
          <text x="218" y="119" textAnchor="end" fill="#1c6b4e" fontSize="9.5" fontWeight="700" fontFamily="sans-serif">Secured</text>
          <rect x="18" y="126" width="200" height="6" rx="3" fill="#eaf1ec" />
          <rect x="18" y="126" width="92" height="6" rx="3" fill="#3fc496" />

          {/* Bottom Safe to spend pill */}
          <rect x="18" y="140" width="200" height="20" rx="6" fill="#d7efe1" />
          <text x="26" y="153" fill="#144332" fontSize="9" fontWeight="700" fontFamily="sans-serif">Safe to Spend</text>
          <text x="210" y="153" textAnchor="end" fill="#144332" fontSize="10" fontWeight="800" fontFamily="sans-serif">$1,400</text>
        </g>

        {/* Flow arrow from hub down-right to Profit Secured vault */}
        <path d="M405 348 L452 376" stroke="#25a77d" strokeWidth="3" strokeLinecap="round" />
        <polygon points="456,379 445,379 451,370" fill="#25a77d" />

        {/* Bottom-right Profit Secured vault module */}
        <g filter="url(#softShadow)">
          {/* Vault isometric box */}
          <polygon points="490,378 538,405 490,432 442,405" fill="#2e5848" stroke="#47806a" strokeWidth="1" />
          <polygon points="442,405 490,432 490,484 442,457" fill="url(#vaultBody)" />
          <polygon points="490,432 538,405 538,457 490,484" fill="#153227" />
          {/* Vault door ring */}
          <ellipse cx="466" cy="442" rx="11" ry="15" transform="rotate(-22 466 442)" fill="#204537" stroke="#53c79e" strokeWidth="1.8" />
          <circle cx="466" cy="442" r="4" fill="#6ae8bc" />

          {/* Green "Profit Secured" badge */}
          <rect x="444" y="486" width="98" height="24" rx="7" fill="#196b4d" stroke="#7be5be" strokeWidth="1" />
          <text x="493" y="502" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="700" fontFamily="sans-serif">
            Profit Secured
          </text>
        </g>

        {/* Extra tiny worker & stack of bills beside vault */}
        <g>
          <ellipse cx="416" cy="474" rx="7" ry="3.5" fill="#c7d3cb" />
          <rect x="412" y="451" width="8" height="20" rx="4" fill="#1b533e" />
          <circle cx="416" cy="445" r="4.5" fill="#dfb08c" />
          {/* Bill stack */}
          <rect x="546" y="456" width="24" height="10" rx="2" fill="#299d73" />
          <rect x="546" y="451" width="24" height="10" rx="2" fill="#3fc496" stroke="#c8f7e6" strokeWidth="0.8" />
        </g>
      </svg>
    </div>
  );
}
