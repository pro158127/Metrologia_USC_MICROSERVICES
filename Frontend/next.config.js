// next.config.js
/** @type {import('next').NextConfig} */
const nextConfig = {
  // La imagen/Compose de servidor monta el código como solo lectura; desactiva
  // el archivo AGENTS.md que Next.js intenta generar al iniciar `next dev`.
  agentRules: false,

  // Oculta el indicador visual de desarrollo de Next.js. Los errores siguen
  // apareciendo en la terminal y en la consola del navegador.
  devIndicators: false,

  // allowedDevOrigins es útil en desarrollo para los assets estáticos
  allowedDevOrigins: [
    'localhost:3000',
    'localhost',
    '127.0.0.1',
    'metrologia.usc.edu.co',
    '*.devtunnels.ms'
  ],

  experimental: {
    // Next 16.5 genera instrucciones AGENTS.md durante el arranque; el código
    // del contenedor es de solo lectura y este proyecto no necesita ese archivo.
    agentUpgrade: false,
    serverActions: {
      bodySizeLimit: '20mb',
      allowedOrigins: [
        'localhost:3000',
        '*.devtunnels.ms'
      ]
    },
    // Reduce el grafo de módulos de librerías pesadas en desarrollo.
    optimizePackageImports: ['recharts', 'xlsx', 'exceljs', 'lucide-react']
  },


};

module.exports = nextConfig;
