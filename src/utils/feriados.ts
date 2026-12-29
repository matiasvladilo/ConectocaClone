/** La lista de feriados con `fecha` incluida: ordenada y sin repetidos. Sin fecha, queda igual. */
export const conFeriado = (feriados: string[], fecha: string): string[] =>
  fecha ? [...new Set([...feriados, fecha])].sort() : feriados;
