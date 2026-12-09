"use client";

import { useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
  /** Spotlight tint color in rgba format */
  spotlightColor?: string;
  /** Enable subtle 3D perspective tilt on fine pointer devices */
  tilt?: boolean;
  /** Maximum tilt angle in degrees */
  maxTilt?: number;
}

export default function SpotlightCard({
  children,
  className = "",
  spotlightColor = "rgba(16, 185, 129, 0.14)",
  tilt = false,
  maxTilt = 3.5,
  onPointerMove,
  onPointerLeave,
  ...rest
}: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [spot, setSpot] = useState({ x: 0, y: 0, active: false });
  const [transform, setTransform] = useState("perspective(900px) rotateX(0deg) rotateY(0deg)");

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(e);
    if (e.pointerType !== "mouse" || reduced) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    setSpot({ x, y, active: true });

    if (tilt) {
      const rx = ((y / r.height - 0.5) * -2 * maxTilt).toFixed(2);
      const ry = ((x / r.width - 0.5) * 2 * maxTilt).toFixed(2);
      setTransform(`perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) translate3d(0, -2px, 0)`);
    }
  };

  const handleLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerLeave?.(e);
    setSpot((s) => ({ ...s, active: false }));
    if (tilt) {
      setTransform("perspective(900px) rotateX(0deg) rotateY(0deg) translate3d(0, 0, 0)");
    }
  };

  return (
    <div
      ref={ref}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      style={
        tilt && !reduced
          ? {
              transform,
              transition: spot.active
                ? "transform 120ms cubic-bezier(0.22, 1, 0.36, 1), border-color 220ms ease, box-shadow 220ms ease"
                : "transform 420ms cubic-bezier(0.22, 1, 0.36, 1), border-color 220ms ease, box-shadow 220ms ease",
              willChange: "transform",
            }
          : undefined
      }
      className={`panel group overflow-hidden transition-[border-color,box-shadow] duration-300 hover:border-white/[0.16] hover:shadow-[0_14px_40px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.1)] ${className}`}
      {...rest}
    >
      {/* Cursor-following surface spotlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px rounded-[inherit] transition-opacity duration-300"
        style={{
          opacity: spot.active ? 1 : 0,
          background: `radial-gradient(320px circle at ${spot.x}px ${spot.y}px, ${spotlightColor}, transparent 68%)`,
        }}
      />
      {/* Subtle specular border reveal */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-300"
        style={{
          opacity: spot.active ? 1 : 0,
          padding: "1px",
          background: `radial-gradient(240px circle at ${spot.x}px ${spot.y}px, rgba(255,255,255,0.28), transparent 70%)`,
          WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
