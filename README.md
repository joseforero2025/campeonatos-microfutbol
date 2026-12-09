# Campeonatos de Microfútbol

Aplicación local para crear campeonatos, registrar equipos y guardar sus
jugadores en una base de datos SQLite.

## Requisitos

- Node.js 22.13 o superior.

## Iniciar en Windows

Abre la terminal en la carpeta del proyecto y ejecuta:

```powershell
npm.cmd install
npm.cmd run dev
```

Abre en el navegador la dirección que muestra Vite, normalmente
`http://localhost:5173`.

El comando inicia la interfaz web y una API REST local. La base de datos se
crea automáticamente en `data/campeonatos.sqlite` y permanece en este
computador. Los archivos de la base de datos están excluidos de Git.

## Funciones actuales

- Crear varios campeonatos.
- Agregar equipos a cada campeonato.
- Agregar jugadores a cada equipo con nombre y número de camiseta único.
- Sortear 20 equipos una sola vez en 4 grupos de 5.
- Generar las 5 fechas de cada grupo, con partidos de ida única.
- Consultar los registros después de cerrar y volver a iniciar la aplicación.

Los resultados, las clasificaciones, las fases eliminatorias y las estadísticas
se agregarán en etapas posteriores.
