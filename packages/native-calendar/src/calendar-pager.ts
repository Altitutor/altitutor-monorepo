import { useLayoutEffect } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { cancelAnimation, clamp, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic } from './calendar-haptics';

import { calendarSwipeDirection } from './calendar-model';

export function useCalendarPager(
  index: number,
  step: number,
  width: number,
  onShift: (days: number) => void,
) {
  const position = useSharedValue(index);
  const dragStart = useSharedValue(index);

  useLayoutEffect(() => {
    position.set(index);
  }, [index, position, step, width]);

  const createPan = () => Gesture.Pan()
    .maxPointers(1)
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onStart(() => {
      cancelAnimation(position);
      dragStart.set(position.get());
    })
    .onUpdate((event) => {
      position.set(clamp(dragStart.get() - event.translationX * step / width, index - step, index + step));
    })
    .onEnd((event, success) => {
      const direction = success ? calendarSwipeDirection(event.translationX, event.velocityX, width) : 0;
      if (direction !== 0) scheduleOnRN(haptic);
      position.set(withSpring(index + direction * step, {
        duration: 400,
        dampingRatio: 0.8,
        overshootClamping: true,
        velocity: -event.velocityX * step / width,
        reduceMotion: ReduceMotion.System,
      }, (finished) => {
        if (finished && direction !== 0) scheduleOnRN(onShift, direction * step);
      }));
    });

  return { createPan, position };
}

export function useCalendarPageStyle(position: SharedValue<number>, index: number, step: number, width: number) {
  return useAnimatedStyle(() => ({
    transform: [{ translateX: (index - position.get() - step) * width / step }],
  }));
}
