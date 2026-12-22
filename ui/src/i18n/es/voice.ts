// Dictado en el dispositivo (ui/src/voice): el micrófono, su caja y sus preferencias.
export const voice = {
  'voice.dictate': 'Dictar',
  'voice.title': 'Dictado en este dispositivo',
  'voice.consent':
    'La primera vez se descarga el modelo {name} desde Hugging Face ({mb} MB). El audio no sale de este dispositivo: aquí se convierte en texto y no se guarda.',
  'voice.consent.partial': 'Ya se descargaron {mb} MB.',
  'voice.consent.lowMemory':
    'Este dispositivo tiene poca memoria: el modelo ligero puede funcionar mejor.',
  'voice.consent.yes': 'Descargar {mb} MB',
  'voice.consent.no': 'Ahora no',
  'voice.consent.light': 'Usar el ligero: {name} ({mb} MB, comete más errores)',
  'voice.consent.full': 'Usar el preciso: {name} ({mb} MB)',
  'voice.licence': '{name}, licencia {licence}',
  'voice.downloading': 'Descargando {name}: {done} de {mb} MB',
  'voice.pause': 'Detener la descarga',
  'voice.checking': 'Probando el modelo en este dispositivo…',
  'voice.ready': 'Listo. Toca el micrófono y habla.',
  'voice.ok': 'Entendido',
  'voice.listening': 'Escuchando',
  'voice.preparing': 'Escuchando · preparando el modelo, ya puedes hablar',
  'voice.finishing': 'Escribiendo lo último…',
  'voice.done': 'Listo',
  'voice.cancel': 'Cancelar',
  'voice.close': 'Cerrar',
  'voice.provisional': 'Provisional: puede cambiar',
  'voice.hint': 'Subrayado punteado: todavía provisional. Nada se envía hasta que lo envíes.',
  'voice.error.denied':
    'El navegador no deja que esta página use el micrófono. Permítelo en los permisos de este sitio y vuelve a intentar.',
  'voice.error.nomic': 'No se encontró un micrófono, o lo está usando otro programa.',
  'voice.error.offline':
    'El modelo todavía no está en este dispositivo y no hay conexión. Se descarga una sola vez.',
  'voice.error.network': 'La descarga se cortó. Lo que llegó se guarda.',
  'voice.error.corrupt': 'Una parte del modelo no es el archivo esperado, así que se descartó.',
  'voice.error.lost':
    'El micrófono se cortó: desconectado, bloqueado o en uso por otra app. Lo que se había oído queda en la caja.',
  'voice.error.full': 'No hay espacio en este dispositivo para el modelo.',
  'voice.error.stuck': 'El modelo no respondió, así que se detuvo.',
  'voice.error.memory': 'Este dispositivo no tuvo memoria suficiente para el modelo.',
  'voice.error.failed': 'El dictado falló.',
  'voice.error.empty': 'No se oyó ninguna palabra.',
  'voice.retry': 'Volver a intentar',
  'voice.resume': 'Seguir la descarga',
  'voice.useLight': 'Usar el ligero: {name} ({mb} MB)',
  'voice.section': 'Dictado',
  'voice.settings.note':
    'Hablas y las palabras se escriben donde estás escribiendo. El modelo funciona en este dispositivo; el audio no sale de él y no se guarda.',
  'voice.settings.insecure':
    'Esta página no puede usar el micrófono: necesita una dirección segura (HTTPS). En un teléfono, conéctalo con Tailscale.',
  'voice.settings.model': 'Modelo',
  'voice.settings.parakeet': 'Más preciso. Reconoce 25 idiomas por sí solo. Necesita más memoria.',
  'voice.settings.whisper':
    'Ligero: se descarga y funciona más rápido, con más errores. Escribe en el idioma de la interfaz.',
  'voice.settings.here': 'En este dispositivo: {mb} MB',
  'voice.settings.partly': 'Descargado en parte: {done} de {mb} MB',
  'voice.settings.absent': 'Sin descargar: {mb} MB',
  'voice.settings.download': 'Descargar',
  'voice.settings.delete': 'Borrar de este dispositivo',
} as const;
