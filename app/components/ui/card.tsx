import * as React from "react";

import { cn } from "@/lib/utils";

// Exactly what Card hands to the element it renders as. Kept to these four keys
// on purpose: widening it to ComponentProps<"div"> would make an anchor element
// like `<Link>` unassignable, because their event-handler types disagree on the
// currentTarget under strictFunctionTypes.
type CardInjectedProps = {
  className?: string;
  children?: React.ReactNode;
  "data-slot"?: string;
  "data-size"?: string;
};

type CardProps = React.ComponentProps<"div"> & {
  size?: "default" | "sm";
  /**
   * `elevated` is the standalone card (shadow plus hairline ring) used on the
   * login surfaces. `outline` is the panel tile: a plain border,
   * no elevation, for grids and stacked setting blocks where a shadow per item
   * would read as a pile of floating panels.
   */
  variant?: "elevated" | "outline";
  /**
   * Render as another element, e.g. `render={<Link href="…" />}` to make the
   * whole card one link. Deliberately a cloneElement rather than Base UI's
   * `useRender`: that is a hook, and it would force `"use client"` on every
   * page that renders a Card.
   */
  render?: React.ReactElement<CardInjectedProps>;
};

function Card({ className, size = "default", variant = "elevated", render, ...props }: CardProps) {
  const cardClassName = cn(
    "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground [--card-spacing:--spacing(6)] has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(4)] *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
    variant === "elevated" ? "shadow-xs ring-1 ring-foreground/10" : "border",
    className,
  );

  if (render !== undefined) {
    return React.cloneElement(render, {
      "data-slot": "card",
      "data-size": size,
      ...props,
      className: cn(cardClassName, render.props.className),
    });
  }

  return <div data-slot="card" data-size={size} className={cardClassName} {...props} />;
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
        className,
      )}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "font-heading text-base leading-normal font-medium group-data-[size=sm]/card:text-sm",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn("col-start-2 row-span-2 row-start-1 self-start justify-self-end", className)}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="card-content" className={cn("px-(--card-spacing)", className)} {...props} />
  );
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center rounded-b-xl px-(--card-spacing) [.border-t]:pt-(--card-spacing)",
        className,
      )}
      {...props}
    />
  );
}

export { Card, CardHeader, CardFooter, CardTitle, CardAction, CardDescription, CardContent };
