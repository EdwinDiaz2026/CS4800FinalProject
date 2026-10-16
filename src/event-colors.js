// Stable IDs keep stored events independent of future palette/layout changes.
const COLOR_FAMILIES = [
  ['Rose', '#fda4af', '#e11d48', '#9f1239'],
  ['Red', '#fca5a5', '#dc2626', '#991b1b'],
  ['Orange', '#fdba74', '#ea580c', '#9a3412'],
  ['Amber', '#fcd34d', '#d97706', '#92400e'],
  ['Lime', '#bef264', '#65a30d', '#3f6212'],
  ['Green', '#86efac', '#16a34a', '#166534'],
  ['Teal', '#5eead4', '#0d9488', '#115e59'],
  ['Cyan', '#67e8f9', '#0891b2', '#155e75'],
  ['Blue', '#93c5fd', '#2563eb', '#1e40af'],
  ['Indigo', '#a5b4fc', '#4f46e5', '#3730a3'],
  ['Purple', '#d8b4fe', '#9333ea', '#6b21a8'],
  ['Pink', '#f9a8d4', '#db2777', '#9d174d'],
];
export const eventColors = COLOR_FAMILIES.flatMap(([name, ...hexes]) =>
  hexes.map((hex, index) => ({
    id: `${name.toLowerCase()}-${index + 1}`,
    name: `${['Soft', 'Vivid', 'Deep'][index]} ${name.toLowerCase()}`,
    hex,
  })),
);
export const defaultEventColor = 'teal-2';
export function eventColor(id) {
  return (
    eventColors.find(color => color.id === id) ||
    eventColors.find(color => color.id === defaultEventColor)
  );
}
