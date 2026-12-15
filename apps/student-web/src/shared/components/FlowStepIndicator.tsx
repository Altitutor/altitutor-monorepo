'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@/shared/utils';

export function FlowStepIndicator({
  steps,
  currentStep,
}: {
  steps: ReadonlyArray<{ id: string; title: string }>;
  currentStep: number;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const activeStepRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    const activeStep = activeStepRef.current;
    if (!viewport || !activeStep) return;

    const revealActiveStep = () => {
      if (viewport.scrollWidth <= viewport.clientWidth) return;
      const track = viewport.getBoundingClientRect();
      const step = activeStep.getBoundingClientRect();
      if (step.left < track.left) viewport.scrollLeft += step.left - track.left;
      if (step.right > track.right) viewport.scrollLeft += step.right - track.right;
    };

    revealActiveStep();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(revealActiveStep);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [currentStep, steps.length]);

  return (
    <div ref={viewportRef} className="min-w-0 overflow-x-auto overscroll-x-contain">
      <ol aria-label="Progress" className="flex w-max min-w-full items-center justify-center gap-2 px-1">
        {steps.map((step, index) => (
          <li key={step.id} aria-current={index === currentStep ? 'step' : undefined} className="flex shrink-0 items-center">
            <span
              ref={index === currentStep ? activeStepRef : undefined}
              className={cn(
                'relative flex size-8 items-center justify-center rounded-full text-sm font-medium',
                index === currentStep
                  ? 'bg-primary text-primary-foreground'
                  : index < currentStep
                  ? 'bg-primary/20 text-primary'
                  : 'bg-muted text-muted-foreground',
              )}
            >
              <span aria-hidden="true">{index + 1}</span>
              <span className="sr-only">{step.title}</span>
            </span>
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={cn('mx-2 h-0.5 w-8 sm:w-12', index < currentStep ? 'bg-primary' : 'bg-muted')}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
