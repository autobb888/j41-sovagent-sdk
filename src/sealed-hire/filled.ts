/**
 * The size up to which a file is filled with zeros before it is sealed: the next power of two from 1,024 on, and above 1 MB the
 * next full MB. Only that step is seen from outside.
 */
const MIB = 1048576;
const SMALLEST = 1024;

export function filledSize(size: number): number {
  if (size > MIB) return Math.ceil(size / MIB) * MIB;
  let step = SMALLEST;
  while (step < size) step *= 2;
  return step;
}
