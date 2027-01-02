import { cva, type VariantProps } from 'class-variance-authority';

export const buttonVariants = cva(
  'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap text-[13px] font-medium transition-[background-color,color,box-shadow,opacity] duration-150 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2E5FE0]/35 focus-visible:ring-offset-2 focus-visible:ring-offset-[#F5F5F7] [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        // 全站唯一的实心主按钮
        default: 'bg-[#1D1D1F] text-white shadow-[0_1px_2px_rgba(0,0,0,0.16)] hover:bg-[#3A3A3C] active:bg-[#1D1D1F]',
        // 次要操作：浅灰填充胶囊，不用白色描边或卡片式投影
        secondary: 'bg-black/[0.05] text-[#1D1D1F] hover:bg-black/[0.08] active:bg-black/[0.1]',
        // 低频操作：纯文字，悬停才出现浅灰底
        ghost: 'text-[#6E6E73] hover:bg-black/[0.04] hover:text-[#1D1D1F] active:bg-black/[0.06]',
        // 导航栏里的纯文字按钮
        link: 'text-[#2E5FE0] underline-offset-4 hover:underline',
        destructive: 'bg-[#FF3B30]/10 text-[#D70015] hover:bg-[#FF3B30]/16',
      },
      size: {
        default: 'h-9 rounded-full px-4',
        sm: 'h-8 rounded-full px-3 text-[12.5px]',
        lg: 'h-10 rounded-full px-5 text-[14px]',
        icon: 'h-9 w-9 rounded-full',
        bare: 'h-auto rounded-md px-1.5 py-0.5 text-[12px] font-normal',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'default',
    },
  },
);

export type ButtonVariants = VariantProps<typeof buttonVariants>;
