/**
 * Tipo de cambio del día para mostrar el saldo único de una reservación
 * (informativo: el definitivo es el de la Ficha de Salida). Se consulta una
 * vez por sesión.
 */
import { useEffect, useState } from 'react';
import { textoFuente, traerTipoCambio } from '../salida/tipos';

export interface TipoCambioHoy {
  valor: number;
  fuente: string;
}

let pendiente: Promise<TipoCambioHoy | null> | null = null;

function consultar(): Promise<TipoCambioHoy | null> {
  if (!pendiente) {
    const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
    pendiente = traerTipoCambio(hoy)
      .then((tc) => ({ valor: tc.valor, fuente: textoFuente(tc) }))
      .catch(() => {
        pendiente = null; // reintenta la próxima vez
        return null;
      });
  }
  return pendiente;
}

export function useTipoCambioHoy(): TipoCambioHoy | null {
  const [tc, setTc] = useState<TipoCambioHoy | null>(null);
  useEffect(() => {
    let vivo = true;
    consultar().then((x) => vivo && setTc(x));
    return () => {
      vivo = false;
    };
  }, []);
  return tc;
}
