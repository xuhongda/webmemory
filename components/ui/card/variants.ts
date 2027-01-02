import { cva } from 'class-variance-authority';

/**
 * 设计基准（docs/design-principles.md）定版的四种卡片「光面温度」，不得随意新增第五种。
 * 核心手法：卡底保持纯白（正文落在白底上），颜色只以「右上角发散光晕」的形式存在——
 * 光源在右上角边缘、用大椭圆半径配多段平滑色标一路衰减到纯白，禁止整卡铺暖色纸底或小圆斑：
 * - plain：纯白，用于高密度流水、推荐卡片流与设置表单
 * - iris：右上角暖金阳光发散（#F5E7CF 起，86% 回纯白），仅用于「今日记忆」主卡
 * - sky：右侧天青晨光发散（#E8F0FD 起，90% 回纯白），用于结构化的主题归纳卡
 * - warm：右上角柔暖光发散（#F7ECDA 起，80% 回纯白），用于「值得继续研究」与热榜卡
 */
export const cardVariants = cva(
  'rounded-[18px] text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.03),0_12px_30px_-22px_rgba(0,0,0,0.10)]',
  {
    variants: {
      tone: {
        plain: 'bg-white',
        iris: 'bg-[radial-gradient(ellipse_88%_135%_at_98%_0%,#F5E7CF_0%,#F9EFE0_26%,#FCF7EF_54%,#FFFFFF_86%)]',
        sky: 'bg-[radial-gradient(ellipse_72%_115%_at_100%_0%,#E8F0FD_0%,#F0F5FE_30%,#F9FBFF_60%,#FFFFFF_90%)]',
        warm: 'bg-[radial-gradient(ellipse_85%_95%_at_100%_0%,#F7ECDA_0%,#FBF4EA_34%,#FFFFFF_80%)]',
      },
      // 可交互卡片悬停：内嵌阴影（小红书式内部暗角），外投影收弱；不改背景色/光晕、不做位移缩放
      interactive: {
        true: 'transition-shadow duration-200 hover:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.07),inset_0_0_32px_-12px_rgba(0,0,0,0.10),inset_0_2px_8px_rgba(0,0,0,0.04),0_1px_2px_rgba(0,0,0,0.02)] focus-within:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.07),inset_0_0_32px_-12px_rgba(0,0,0,0.10),inset_0_2px_8px_rgba(0,0,0,0.04),0_1px_2px_rgba(0,0,0,0.02)]',
        false: '',
      },
    },
    defaultVariants: {
      tone: 'plain',
      interactive: false,
    },
  },
);

export type CardTone = 'plain' | 'iris' | 'sky' | 'warm';
