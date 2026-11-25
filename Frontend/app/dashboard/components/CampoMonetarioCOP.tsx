"use client";

import { useId, useState } from "react";

const MONTO_MAXIMO = 9_999_999_999.99;
const formato = new Intl.NumberFormat("es-CO", {
  useGrouping: "always",
  maximumFractionDigits: 2,
});

type Props = {
  etiqueta: string;
  value: number;
  onChange: (valor: number) => void;
  className?: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
};

export function CampoMonetarioCOP({ etiqueta, value, onChange, className = "", id, disabled, required }: Props) {
  const idUnidad = useId();
  const [edicion, setEdicion] = useState<string | null>(null);
  const texto = edicion ?? formato.format(value);

  const escribir = (input: HTMLInputElement, entrada: string, posicion: number) => {
    const caracteresAntes = entrada.slice(0, posicion).replace(/[.\s]/g, "").length;
    const sinGrupos = entrada.replace(/[.\s]/g, "");
    if (!/^\d*(,\d{0,2})?$/.test(sinGrupos)) return;

    const [entero, decimal] = sinGrupos.split(",");
    const digitos = entero.replace(/^0+(?=\d)/, "");
    const numero = Number(`${digitos || "0"}${decimal ? `.${decimal}` : ""}`);
    if (numero > MONTO_MAXIMO) return;

    const agrupado = (digitos || (decimal !== undefined ? "0" : "")).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    const nuevoTexto = decimal === undefined ? agrupado : `${agrupado},${decimal}`;
    const ajuste = digitos.length - entero.length + (digitos || decimal === undefined ? 0 : 1);
    let caret = 0;
    let pendientes = Math.max(0, caracteresAntes + ajuste);
    while (caret < nuevoTexto.length && pendientes > 0) {
      if (nuevoTexto[caret] !== ".") pendientes--;
      caret++;
    }

    setEdicion(nuevoTexto);
    onChange(numero);
    window.requestAnimationFrame(() => {
      if (document.activeElement === input && input.value === nuevoTexto) input.setSelectionRange(caret, caret);
    });
  };

  return (
    <div className={`relative min-w-0 ${className}`}>
      <span id={idUnidad} className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[10px] font-bold text-slate-600">COP</span>
      <input
        id={id}
        aria-label={etiqueta}
        aria-describedby={idUnidad}
        type="text"
        lang="es-CO"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        value={texto}
        disabled={disabled}
        required={required}
        onFocus={() => setEdicion(value === 0 ? "" : formato.format(value))}
        onBlur={() => setEdicion(null)}
        onChange={(e) => {
          const input = e.currentTarget;
          const posicion = input.selectionStart ?? input.value.length;
          const evento = e.nativeEvent as InputEvent;
          const escribePunto = evento.inputType === "insertText" && evento.data === "." && !texto.includes(",");
          // Algunos teclados decimales móviles ofrecen un punto en vez de coma.
          const entrada = escribePunto
            ? input.value.slice(0, posicion - 1) + "," + input.value.slice(posicion)
            : input.value;
          escribir(input, entrada, posicion);
        }}
        className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-10 pr-2 text-right font-mono text-xs font-semibold text-slate-700 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 disabled:bg-slate-100"
      />
    </div>
  );
}
