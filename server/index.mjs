import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const serverDirectory = dirname(fileURLToPath(import.meta.url))
const dataDirectory = join(serverDirectory, '..', 'data')
const databasePath =
  process.env.CAMPEONATOS_DB_PATH ?? join(dataDirectory, 'campeonatos.sqlite')
mkdirSync(dirname(databasePath), { recursive: true })

const database = new DatabaseSync(databasePath)
database.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS tournaments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    UNIQUE (tournament_id, name)
  );
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    shirt_number INTEGER NOT NULL CHECK (shirt_number > 0),
    UNIQUE (team_id, shirt_number)
  );
`)

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(data))
}

async function readJson(request) {
  let content = ''

  for await (const chunk of request) {
    content += chunk
    if (content.length > 100_000) {
      throw new HttpError(413, 'La solicitud es demasiado grande.')
    }
  }

  try {
    return JSON.parse(content)
  } catch {
    throw new HttpError(400, 'La solicitud debe contener JSON válido.')
  }
}

function validateName(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new HttpError(400, `Escribe el nombre ${label}.`)
  }

  const name = value.trim()
  if (name.length > 80) {
    throw new HttpError(400, `El nombre ${label} no puede superar 80 caracteres.`)
  }

  return name
}

function getId(value, label) {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(400, `El identificador de ${label} no es válido.`)
  }
  return id
}

function handleUniqueConstraint(error, message) {
  if (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed')
  ) {
    throw new HttpError(409, message)
  }
  throw error
}

async function handleRequest(request, response) {
  try {
    const url = new URL(request.url, 'http://localhost')

    if (url.pathname === '/api/tournaments' && request.method === 'GET') {
      const tournaments = database
        .prepare(
          `SELECT tournaments.id, tournaments.name,
             COUNT(teams.id) AS team_count
           FROM tournaments
           LEFT JOIN teams ON teams.tournament_id = tournaments.id
           GROUP BY tournaments.id
           ORDER BY tournaments.id DESC`,
        )
        .all()
      sendJson(response, 200, tournaments)
      return
    }

    if (url.pathname === '/api/tournaments' && request.method === 'POST') {
      const body = await readJson(request)
      const name = validateName(body?.name, 'del campeonato')
      const result = database
        .prepare('INSERT INTO tournaments (name) VALUES (?)')
        .run(name)
      sendJson(response, 201, {
        id: Number(result.lastInsertRowid),
        name,
        team_count: 0,
      })
      return
    }

    const teamsRoute = url.pathname.match(/^\/api\/tournaments\/(\d+)\/teams$/)
    if (teamsRoute && request.method === 'GET') {
      const tournamentId = getId(teamsRoute[1], 'campeonato')
      const tournament = database
        .prepare('SELECT id FROM tournaments WHERE id = ?')
        .get(tournamentId)
      if (!tournament) throw new HttpError(404, 'No se encontró el campeonato.')

      const teams = database
        .prepare(
          `SELECT teams.id, teams.tournament_id, teams.name,
             COUNT(players.id) AS player_count
           FROM teams
           LEFT JOIN players ON players.team_id = teams.id
           WHERE teams.tournament_id = ?
           GROUP BY teams.id
           ORDER BY teams.id`,
        )
        .all(tournamentId)
      sendJson(response, 200, teams)
      return
    }

    if (teamsRoute && request.method === 'POST') {
      const tournamentId = getId(teamsRoute[1], 'campeonato')
      const tournament = database
        .prepare('SELECT id FROM tournaments WHERE id = ?')
        .get(tournamentId)
      if (!tournament) throw new HttpError(404, 'No se encontró el campeonato.')

      const body = await readJson(request)
      const name = validateName(body?.name, 'del equipo')
      let result
      try {
        result = database
          .prepare('INSERT INTO teams (tournament_id, name) VALUES (?, ?)')
          .run(tournamentId, name)
      } catch (error) {
        handleUniqueConstraint(
          error,
          'Ya existe un equipo con ese nombre en este campeonato.',
        )
      }

      sendJson(response, 201, {
        id: Number(result.lastInsertRowid),
        tournament_id: tournamentId,
        name,
        player_count: 0,
      })
      return
    }

    const playersRoute = url.pathname.match(/^\/api\/teams\/(\d+)\/players$/)
    if (playersRoute && request.method === 'GET') {
      const teamId = getId(playersRoute[1], 'equipo')
      const team = database
        .prepare('SELECT id FROM teams WHERE id = ?')
        .get(teamId)
      if (!team) throw new HttpError(404, 'No se encontró el equipo.')

      const players = database
        .prepare(
          `SELECT id, team_id, name, shirt_number
           FROM players
           WHERE team_id = ?
           ORDER BY shirt_number, id`,
        )
        .all(teamId)
      sendJson(response, 200, players)
      return
    }

    if (playersRoute && request.method === 'POST') {
      const teamId = getId(playersRoute[1], 'equipo')
      const team = database
        .prepare('SELECT id FROM teams WHERE id = ?')
        .get(teamId)
      if (!team) throw new HttpError(404, 'No se encontró el equipo.')

      const body = await readJson(request)
      const name = validateName(body?.name, 'del jugador')
      const shirtNumber = Number(body?.shirt_number)
      if (!Number.isSafeInteger(shirtNumber) || shirtNumber < 1 || shirtNumber > 999) {
        throw new HttpError(
          400,
          'El número de camiseta debe ser un número entero entre 1 y 999.',
        )
      }

      let result
      try {
        result = database
          .prepare(
            'INSERT INTO players (team_id, name, shirt_number) VALUES (?, ?, ?)',
          )
          .run(teamId, name, shirtNumber)
      } catch (error) {
        handleUniqueConstraint(
          error,
          'Ese número de camiseta ya está registrado en este equipo.',
        )
      }

      sendJson(response, 201, {
        id: Number(result.lastInsertRowid),
        team_id: teamId,
        name,
        shirt_number: shirtNumber,
      })
      return
    }

    sendJson(response, 404, { error: 'No se encontró esa ruta de la API.' })
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(response, error.status, { error: error.message })
      return
    }

    console.error('Error en la API local:', error)
    sendJson(response, 500, {
      error: 'Ocurrió un error interno. Revisa la terminal para más información.',
    })
  }
}

const port = Number(process.env.API_PORT ?? 3001)
const server = createServer(handleRequest)

server.listen(port, '127.0.0.1', () => {
  console.log(`API local lista en http://127.0.0.1:${port}`)
  console.log(`Base de datos: ${databasePath}`)
})
