import { forwardRef } from 'react';
import type { LucideProps } from 'lucide-react';

export const AltiAgentIcon = forwardRef<SVGSVGElement, LucideProps>(function AltiAgentIcon(
  { size = 24, color = 'currentColor', ...props }, ref,
) {
  return (
    <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true" {...props}>
      <path transform="translate(-4 -1) scale(.025)" d="M830.56,884.51c25.91,0.01,42.81-27.19,31.33-50.41L561.13,210.69c-4.17-9.38-13.15-15.2-23.41-15.2s-19.23,5.82-23.41,15.2L220.18,831.36c-11.86,24.42,5.91,52.83,33.06,52.85L830.56,884.51z M596.12,399.49l213.12,424.63L656.66,637.44L617.71,749.9l-35.39,52.99l-46.11-42.38l-32.32-65.92l-32.5,50.14l-36.23-153.95l-165.09,235.7l215.77-430.43c6.37-14.29,17.01-26.56,30.98-33.61c15.76-7.95,31.11-7.56,47.17,1.17C578.44,371.47,589.43,384.46,596.12,399.49z" />
      <path d="m18.5 2 1.4 3.6L23.5 7l-3.6 1.4-1.4 3.6-1.4-3.6L13.5 7l3.6-1.4L18.5 2z" />
    </svg>
  );
});
