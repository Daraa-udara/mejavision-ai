"use client";

import Link from "next/link";
import { useRef } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring } from "framer-motion";

type Variant = "primary" | "ghost" | "danger";

interface BaseProps {
  children: React.ReactNode;
  className?: string;
  variant?: Variant;
  strength?: number;
  title?: string;
  "aria-label"?: string;
}

interface ButtonProps extends BaseProps {
  href?: undefined;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
}

interface LinkProps extends BaseProps {
  href: string;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  disabled?: undefined;
  type?: undefined;
}

const VARIANT_CLASS: Record<Variant, string> = {
  primary: "btn-primary",
  ghost: "btn-ghost",
  danger: "btn-danger",
};

export default function MagneticButton(props: ButtonProps | LinkProps) {
  const {
    children,
    className = "",
    variant = "primary",
    strength = 0.22,
    title,
    "aria-label": ariaLabel,
  } = props;

  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 320, damping: 22, mass: 0.4 });
  const sy = useSpring(y, { stiffness: 320, damping: 22, mass: 0.4 });

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || reduced || props.disabled) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) * strength;
    const dy = (e.clientY - (r.top + r.height / 2)) * strength;
    x.set(Math.max(-8, Math.min(8, dx)));
    y.set(Math.max(-6, Math.min(6, dy)));
  };

  const onLeave = () => {
    x.set(0);
    y.set(0);
  };

  const classes = `${VARIANT_CLASS[variant]} group overflow-hidden ${className}`;

  const sheen = (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
    />
  );

  return (
    <motion.div
      ref={ref}
      style={reduced ? undefined : { x: sx, y: sy }}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      className="inline-flex"
    >
      {"href" in props && props.href !== undefined ? (
        <Link
          href={props.href}
          onClick={props.onClick}
          title={title}
          aria-label={ariaLabel}
          className={classes}
        >
          {sheen}
          <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
        </Link>
      ) : (
        <button
          type={props.type ?? "button"}
          onClick={props.onClick}
          disabled={props.disabled}
          title={title}
          aria-label={ariaLabel}
          className={classes}
        >
          {sheen}
          <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
        </button>
      )}
    </motion.div>
  );
}
