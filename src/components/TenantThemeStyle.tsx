import type { CSSProperties } from "react";
import type { TenantTheme } from "@/lib/domain/tenant";

export function themeToCssVars(theme: TenantTheme): CSSProperties {
  return {
    "--green": theme.primary,
    "--green-deep": theme.primaryDeep,
    "--sage": theme.accentLight,
    "--sage-soft": theme.accentSoft,
    "--navy": theme.secondary,
    "--navy-deep": theme.secondaryDeep,
    "--periwinkle": theme.secondaryLight,
    "--periwinkle-soft": theme.secondarySoft,
    "--paper": theme.paper,
    "--bone": theme.bone,
    "--ink": theme.ink,
    "--ink-2": theme.ink2,
    "--ink-3": theme.ink3,
  } as CSSProperties;
}
