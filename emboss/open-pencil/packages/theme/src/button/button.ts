import { chromeStyles } from '#theme/chrome'
import { focusStyles } from '#theme/focus/styles'

/** In chrome every variant but a link is one pill; the colour alone sets the main button apart. */
const chromePlain = chromeStyles.control
const chromePrimary =
  'chrome:border-0 chrome:bg-accent chrome:text-on-accent chrome:shadow-(--chrome-glow) chrome:enabled:hover:bg-(--chrome-accent-hover) chrome:disabled:hover:bg-accent chrome:focus-visible:outline-offset-2'
const chromeDanger =
  'chrome:border-0 chrome:bg-(--chrome-danger) chrome:text-white chrome:enabled:hover:bg-(--chrome-danger) chrome:disabled:hover:bg-(--chrome-danger) chrome:focus-visible:outline-offset-2'

/** The app's button: a colour, a variant, a size, and a shape. */
export const buttonTheme = {
  slots: {
    base: [
      'inline-flex cursor-pointer items-center justify-center gap-1.5 font-medium whitespace-nowrap select-none transition-colors',
      focusStyles.ring,
      'disabled:cursor-not-allowed disabled:opacity-50',
      chromeStyles.press,
      chromeStyles.disabled
    ],
    icon: 'size-3.5 shrink-0'
  },
  variants: {
    color: {
      neutral: {},
      primary: {},
      error: {}
    },
    variant: {
      solid: {},
      outline: {},
      soft: {},
      subtle: {},
      ghost: {},
      link: { base: 'chrome:h-auto chrome:rounded-md chrome:px-0' }
    },
    size: {
      xs: { base: 'h-6 px-1.5 text-3xs chrome:h-7.75 chrome:px-3.5', icon: 'size-3' },
      sm: { base: 'h-7 px-2 text-xs chrome:h-7.75 chrome:px-3.5' },
      md: { base: 'h-8 px-3 text-xs chrome:h-7.75 chrome:px-3.5' },
      lg: { base: 'h-9 px-3.5 text-sm chrome:text-xs' }
    },
    shape: {
      square: { base: 'rounded chrome:rounded-full' },
      rounded: { base: 'rounded-md chrome:rounded-full' },
      pill: { base: 'rounded-full' }
    }
  },
  compoundVariants: [
    {
      color: 'neutral',
      variant: 'solid',
      class: { base: ['bg-surface text-panel hover:bg-surface/90', chromePlain] }
    } as const,
    {
      color: 'neutral',
      variant: 'outline',
      class: { base: ['border border-border text-surface hover:bg-hover', chromePlain] }
    } as const,
    {
      color: 'neutral',
      variant: 'soft',
      class: { base: ['bg-hover text-surface hover:bg-hover/80', chromePlain] }
    } as const,
    {
      color: 'neutral',
      variant: 'subtle',
      class: {
        base: ['border border-border/60 text-muted hover:bg-hover hover:text-surface', chromePlain]
      }
    } as const,
    {
      color: 'neutral',
      variant: 'ghost',
      class: { base: ['text-muted hover:bg-hover hover:text-surface', chromePlain] }
    } as const,
    {
      color: 'neutral',
      variant: 'link',
      class: { base: 'text-muted hover:text-surface hover:underline' }
    } as const,
    {
      color: 'primary',
      variant: 'solid',
      class: { base: ['bg-primary text-on-primary hover:bg-primary/90', chromePrimary] }
    } as const,
    {
      color: 'primary',
      variant: 'outline',
      class: {
        base: [
          'border border-primary/50 text-primary hover:bg-primary/10',
          chromePlain,
          'chrome:text-primary'
        ]
      }
    } as const,
    {
      color: 'primary',
      variant: 'soft',
      class: {
        base: ['bg-primary/10 text-primary hover:bg-primary/15', chromePlain, 'chrome:text-primary']
      }
    } as const,
    {
      color: 'primary',
      variant: 'subtle',
      class: {
        base: [
          'border border-primary/25 bg-primary/10 text-primary hover:bg-primary/15',
          chromePlain,
          'chrome:text-primary'
        ]
      }
    } as const,
    {
      color: 'primary',
      variant: 'ghost',
      class: { base: ['text-primary hover:bg-primary/10', chromePlain, 'chrome:text-primary'] }
    } as const,
    { color: 'primary', variant: 'link', class: { base: 'text-primary hover:underline' } } as const,
    {
      color: 'error',
      variant: 'solid',
      class: { base: ['bg-error text-inverted hover:bg-error/90', chromeDanger] }
    } as const,
    {
      color: 'error',
      variant: 'outline',
      class: {
        base: [
          'border border-error/50 text-error hover:bg-error/10',
          chromePlain,
          'chrome:text-error'
        ]
      }
    } as const,
    {
      color: 'error',
      variant: 'soft',
      class: {
        base: ['bg-error/10 text-error hover:bg-error/15', chromePlain, 'chrome:text-error']
      }
    } as const,
    {
      color: 'error',
      variant: 'subtle',
      class: {
        base: [
          'border border-error/25 bg-error/10 text-error hover:bg-error/15',
          chromePlain,
          'chrome:text-error'
        ]
      }
    } as const,
    {
      color: 'error',
      variant: 'ghost',
      class: { base: ['text-error hover:bg-error/10', chromePlain, 'chrome:text-error'] }
    } as const,
    { color: 'error', variant: 'link', class: { base: 'text-error hover:underline' } } as const
  ],
  defaultVariants: { color: 'neutral', variant: 'ghost', size: 'sm', shape: 'rounded' } as const
}
