"use client";
export default function Error({ reset }: { reset: () => void }) {
  return (
    <main className="empty">
      <h1>Não foi possível abrir esta tela</h1>
      <p>Tente novamente. Seus registros salvos continuam disponíveis.</p>
      <button onClick={reset}>Tentar novamente</button>
    </main>
  );
}
