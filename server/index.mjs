import { randomInt } from 'node:crypto'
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
  CREATE TABLE IF NOT EXISTS tournament_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    UNIQUE (tournament_id, name)
  );
  CREATE TABLE IF NOT EXISTS group_teams (
    group_id INTEGER NOT NULL REFERENCES tournament_groups(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
    draw_position INTEGER NOT NULL,
    PRIMARY KEY (group_id, team_id),
    UNIQUE (group_id, draw_position)
  );
  CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES tournament_groups(id) ON DELETE CASCADE,
    round_number INTEGER NOT NULL CHECK (round_number > 0),
    match_number INTEGER NOT NULL CHECK (match_number > 0),
    home_team_id INTEGER NOT NULL REFERENCES teams(id),
    away_team_id INTEGER NOT NULL REFERENCES teams(id),
    home_score INTEGER,
    away_score INTEGER,
    CHECK (home_team_id <> away_team_id),
    UNIQUE (group_id, round_number, match_number)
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

function shuffle(items) {
  const shuffledItems = [...items]
  for (let index = shuffledItems.length - 1; index > 0; index--) {
    const swapIndex = randomInt(index + 1)
    ;[shuffledItems[index], shuffledItems[swapIndex]] = [
      shuffledItems[swapIndex],
      shuffledItems[index],
    ]
  }
  return shuffledItems
}

function createRoundRobin(teamIds) {
  const rotation = [...teamIds, null]
  const rounds = []

  for (let roundNumber = 1; roundNumber < rotation.length; roundNumber++) {
    const fixtures = []
    for (let index = 0; index < rotation.length / 2; index++) {
      const firstTeam = rotation[index]
      const secondTeam = rotation[rotation.length - 1 - index]
      if (firstTeam === null || secondTeam === null) continue

      const shouldSwap = (roundNumber + index) % 2 === 0
      fixtures.push(
        shouldSwap
          ? { homeTeamId: secondTeam, awayTeamId: firstTeam }
          : { homeTeamId: firstTeam, awayTeamId: secondTeam },
      )
    }

    rounds.push(fixtures)
    rotation.splice(1, 0, rotation.pop())
  }

  return rounds
}

function loadTournamentDraw(tournamentId) {
  const groups = database
    .prepare(
      `SELECT id, name
       FROM tournament_groups
       WHERE tournament_id = ?
       ORDER BY name`,
    )
    .all(tournamentId)

  if (groups.length === 0) return null

  return {
    groups: groups.map((group) => ({
      ...group,
      teams: database
        .prepare(
          `SELECT teams.id, teams.name, group_teams.draw_position
           FROM group_teams
           JOIN teams ON teams.id = group_teams.team_id
           WHERE group_teams.group_id = ?
           ORDER BY group_teams.draw_position`,
        )
        .all(group.id),
      matches: database
        .prepare(
          `SELECT matches.id, matches.round_number,
             matches.home_team_id, home_team.name AS home_team_name,
             matches.away_team_id, away_team.name AS away_team_name
           FROM matches
           JOIN teams AS home_team ON home_team.id = matches.home_team_id
           JOIN teams AS away_team ON away_team.id = matches.away_team_id
           WHERE matches.group_id = ?
           ORDER BY matches.round_number, matches.match_number`,
        )
        .all(group.id),
    })),
  }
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

    const drawRoute = url.pathname.match(/^\/api\/tournaments\/(\d+)\/draw$/)
    if (drawRoute && request.method === 'GET') {
      const tournamentId = getId(drawRoute[1], 'campeonato')
      const tournament = database
        .prepare('SELECT id FROM tournaments WHERE id = ?')
        .get(tournamentId)
      if (!tournament) throw new HttpError(404, 'No se encontró el campeonato.')

      sendJson(response, 200, loadTournamentDraw(tournamentId))
      return
    }

    if (drawRoute && request.method === 'POST') {
      const tournamentId = getId(drawRoute[1], 'campeonato')
      const tournament = database
        .prepare('SELECT id FROM tournaments WHERE id = ?')
        .get(tournamentId)
      if (!tournament) throw new HttpError(404, 'No se encontró el campeonato.')

      const teams = database
        .prepare(
          'SELECT id FROM teams WHERE tournament_id = ? ORDER BY id',
        )
        .all(tournamentId)
      if (teams.length !== 20) {
        throw new HttpError(
          400,
          `Este campeonato tiene ${teams.length} equipos. Se necesitan exactamente 20 para sortear 4 grupos de 5.`,
        )
      }

      const existingGroups = database
        .prepare(
          'SELECT COUNT(*) AS count FROM tournament_groups WHERE tournament_id = ?',
        )
        .get(tournamentId)
      if (existingGroups.count > 0) {
        throw new HttpError(
          409,
          'Este campeonato ya tiene un sorteo. Los grupos y partidos quedan fijos.',
        )
      }

      const shuffledTeams = shuffle(teams)
      const groupNames = ['A', 'B', 'C', 'D']
      database.exec('BEGIN IMMEDIATE')

      try {
        const groupCheck = database
          .prepare(
            'SELECT COUNT(*) AS count FROM tournament_groups WHERE tournament_id = ?',
          )
          .get(tournamentId)
        if (groupCheck.count > 0) {
          throw new HttpError(
            409,
            'Este campeonato ya tiene un sorteo. Los grupos y partidos quedan fijos.',
          )
        }

        const insertGroup = database.prepare(
          'INSERT INTO tournament_groups (tournament_id, name) VALUES (?, ?)',
        )
        const insertGroupTeam = database.prepare(
          'INSERT INTO group_teams (group_id, team_id, draw_position) VALUES (?, ?, ?)',
        )
        const insertMatch = database.prepare(
          `INSERT INTO matches
            (tournament_id, group_id, round_number, match_number, home_team_id, away_team_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )

        for (let groupIndex = 0; groupIndex < groupNames.length; groupIndex++) {
          const groupResult = insertGroup.run(
            tournamentId,
            groupNames[groupIndex],
          )
          const groupId = Number(groupResult.lastInsertRowid)
          const groupTeams = shuffledTeams.filter(
            (_, teamIndex) => teamIndex % groupNames.length === groupIndex,
          )

          groupTeams.forEach((team, teamIndex) => {
            insertGroupTeam.run(groupId, team.id, teamIndex + 1)
          })

          const rounds = createRoundRobin(
            groupTeams.map((team) => team.id),
          )
          rounds.forEach((fixtures, roundIndex) => {
            fixtures.forEach((fixture, matchIndex) => {
              insertMatch.run(
                tournamentId,
                groupId,
                roundIndex + 1,
                matchIndex + 1,
                fixture.homeTeamId,
                fixture.awayTeamId,
              )
            })
          })
        }

        database.exec('COMMIT')
      } catch (error) {
        try {
          database.exec('ROLLBACK')
        } catch (rollbackError) {
          console.error('No se pudo revertir el sorteo incompleto:', rollbackError)
        }
        throw error
      }

      sendJson(response, 201, loadTournamentDraw(tournamentId))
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

      const existingGroups = database
        .prepare(
          'SELECT COUNT(*) AS count FROM tournament_groups WHERE tournament_id = ?',
        )
        .get(tournamentId)
      if (existingGroups.count > 0) {
        throw new HttpError(
          409,
          'No se pueden agregar equipos después de realizar el sorteo.',
        )
      }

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
