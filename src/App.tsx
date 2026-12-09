import { useEffect, useState, type FormEvent } from 'react'
import './App.css'

type Tournament = {
  id: number
  name: string
  team_count: number
}

type Team = {
  id: number
  tournament_id: number
  name: string
  player_count: number
}

type Player = {
  id: number
  team_id: number
  name: string
  shirt_number: number
}

type DrawTeam = {
  id: number
  name: string
  draw_position: number
}

type Fixture = {
  id: number
  round_number: number
  home_team_id: number
  home_team_name: string
  away_team_id: number
  away_team_name: string
}

type TournamentGroup = {
  id: number
  name: string
  teams: DrawTeam[]
  matches: Fixture[]
}

type TournamentDraw = {
  groups: TournamentGroup[]
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  })
  const body: unknown = await response.json()

  if (!response.ok) {
    const message =
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : 'No se pudo completar la solicitud.'
    throw new Error(message)
  }

  return body as T
}

function App() {
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [teams, setTeams] = useState<Team[]>([])
  const [players, setPlayers] = useState<Player[]>([])
  const [selectedTournamentId, setSelectedTournamentId] = useState<number | null>(
    null,
  )
  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null)
  const [tournamentName, setTournamentName] = useState('')
  const [teamName, setTeamName] = useState('')
  const [playerName, setPlayerName] = useState('')
  const [shirtNumber, setShirtNumber] = useState('')
  const [saving, setSaving] = useState(false)
  const [draw, setDraw] = useState<TournamentDraw | null>(null)
  const [drawLoading, setDrawLoading] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const selectedTournament =
    tournaments.find((tournament) => tournament.id === selectedTournamentId) ??
    null
  const selectedTeam =
    teams.find((team) => team.id === selectedTeamId) ?? null

  useEffect(() => {
    let active = true

    request<Tournament[]>('/api/tournaments')
      .then((items) => {
        if (!active) return
        setTournaments(items)
        setSelectedTournamentId((current) => current ?? items[0]?.id ?? null)
        if (items.length > 0) setDrawLoading(true)
      })
      .catch((cause: unknown) => {
        if (active) setError(getErrorMessage(cause))
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true

    if (selectedTournamentId === null) return

    request<Team[]>(`/api/tournaments/${selectedTournamentId}/teams`)
      .then((items) => {
        if (!active) return
        setTeams(items)
        setSelectedTeamId(items[0]?.id ?? null)
      })
      .catch((cause: unknown) => {
        if (active) setError(getErrorMessage(cause))
      })

    return () => {
      active = false
    }
  }, [selectedTournamentId])

  useEffect(() => {
    let active = true

    if (selectedTournamentId === null) return

    request<TournamentDraw | null>(
      `/api/tournaments/${selectedTournamentId}/draw`,
    )
      .then((tournamentDraw) => {
        if (active) setDraw(tournamentDraw)
      })
      .catch((cause: unknown) => {
        if (active) setError(getErrorMessage(cause))
      })
      .finally(() => {
        if (active) setDrawLoading(false)
      })

    return () => {
      active = false
    }
  }, [selectedTournamentId])

  useEffect(() => {
    let active = true

    if (selectedTeamId === null) return

    request<Player[]>(`/api/teams/${selectedTeamId}/players`)
      .then((items) => {
        if (active) setPlayers(items)
      })
      .catch((cause: unknown) => {
        if (active) setError(getErrorMessage(cause))
      })

    return () => {
      active = false
    }
  }, [selectedTeamId])

  async function createTournament(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')

    try {
      const tournament = await request<Tournament>('/api/tournaments', {
        method: 'POST',
        body: JSON.stringify({ name: tournamentName }),
      })
      setTournaments((current) => [tournament, ...current])
      setTeams([])
      setSelectedTeamId(null)
      setPlayers([])
      setDraw(null)
      setDrawLoading(true)
      setSelectedTournamentId(tournament.id)
      setTournamentName('')
      setNotice(`Campeonato "${tournament.name}" creado.`)
    } catch (cause: unknown) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  async function createTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selectedTournamentId === null) return
    setSaving(true)
    setError('')
    setNotice('')

    try {
      const team = await request<Team>(
        `/api/tournaments/${selectedTournamentId}/teams`,
        {
          method: 'POST',
          body: JSON.stringify({ name: teamName }),
        },
      )
      setTeams((current) => [...current, team])
      setTournaments((current) =>
        current.map((tournament) =>
          tournament.id === selectedTournamentId
            ? { ...tournament, team_count: tournament.team_count + 1 }
            : tournament,
        ),
      )
      setSelectedTeamId(team.id)
      setTeamName('')
      setNotice(`Equipo "${team.name}" agregado.`)
    } catch (cause: unknown) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  async function createPlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selectedTeamId === null) return
    setSaving(true)
    setError('')
    setNotice('')

    try {
      const player = await request<Player>(
        `/api/teams/${selectedTeamId}/players`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: playerName,
            shirt_number: Number(shirtNumber),
          }),
        },
      )
      setPlayers((current) =>
        [...current, player].sort(
          (first, second) => first.shirt_number - second.shirt_number,
        ),
      )
      setTeams((current) =>
        current.map((team) =>
          team.id === selectedTeamId
            ? { ...team, player_count: team.player_count + 1 }
            : team,
        ),
      )
      setPlayerName('')
      setShirtNumber('')
      setNotice(`${player.name} fue agregado a ${selectedTeam?.name}.`)
    } catch (cause: unknown) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  async function createDraw() {
    if (selectedTournamentId === null) return
    setDrawing(true)
    setError('')
    setNotice('')

    try {
      const tournamentDraw = await request<TournamentDraw>(
        `/api/tournaments/${selectedTournamentId}/draw`,
        { method: 'POST' },
      )
      setDraw(tournamentDraw)
      setNotice('Sorteo realizado. Los grupos y partidos quedaron guardados.')
    } catch (cause: unknown) {
      setError(getErrorMessage(cause))
    } finally {
      setDrawing(false)
    }
  }

  function selectTournament(tournamentId: number) {
    if (tournamentId === selectedTournamentId) return
    setTeams([])
    setSelectedTeamId(null)
    setPlayers([])
    setDraw(null)
    setDrawLoading(true)
    setSelectedTournamentId(tournamentId)
  }

  function getErrorMessage(cause: unknown) {
    return cause instanceof Error
      ? cause.message
      : 'Ocurrió un error inesperado.'
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Campeonatos de Microfútbol">
          <span className="brand-mark" aria-hidden="true">
            M
          </span>
          <span>
            <strong>CANCHA</strong>
            <small>GESTIÓN DE CAMPEONATOS</small>
          </span>
        </a>
        <div className="local-status">
          <span className="status-dot" />
          Guardado local en este computador
        </div>
      </header>

      <section className="page-heading">
        <div>
          <p className="eyebrow">TU TORNEO, ORGANIZADO</p>
          <h1>Campeonatos de microfútbol</h1>
          <p className="page-description">
            Registra los equipos y organiza la fase de grupos de tu campeonato.
          </p>
        </div>
        <div className="step-indicator" aria-label="Paso 1 de 3">
          <span className="step step-active">1</span>
          <span className="step-line" />
          <span className="step">2</span>
          <span className="step-line" />
          <span className="step">3</span>
          <span className="step-label">Campeonato&nbsp; · &nbsp;Equipos&nbsp; · &nbsp;Jugadores</span>
        </div>
      </section>

      {(error || notice) && (
        <div
          className={`feedback ${error ? 'feedback-error' : 'feedback-success'}`}
          role={error ? 'alert' : 'status'}
        >
          <span>{error || notice}</span>
          <button
            type="button"
            className="feedback-close"
            aria-label="Cerrar mensaje"
            onClick={() => {
              setError('')
              setNotice('')
            }}
          >
            ×
          </button>
        </div>
      )}

      <div className="workspace">
        <section className="form-column" aria-label="Registro">
          <article className="panel form-panel">
            <div className="panel-heading">
              <span className="number-badge">01</span>
              <div>
                <h2>Crear campeonato</h2>
                <p>Un nombre para identificar tu torneo.</p>
              </div>
            </div>
            <form onSubmit={createTournament} className="form-row">
              <label className="visually-hidden" htmlFor="tournament-name">
                Nombre del campeonato
              </label>
              <input
                id="tournament-name"
                value={tournamentName}
                onChange={(event) => setTournamentName(event.target.value)}
                placeholder="Ej. Copa del Barrio 2026"
                maxLength={80}
                required
              />
              <button type="submit" disabled={saving}>
                Crear
              </button>
            </form>
          </article>

          <article className={`panel form-panel ${!selectedTournament ? 'panel-disabled' : ''}`}>
            <div className="panel-heading">
              <span className="number-badge">02</span>
              <div>
                <h2>Agregar equipo</h2>
                <p>
                  {selectedTournament && draw
                    ? 'El sorteo ya se realizó; no se pueden agregar equipos.'
                    : selectedTournament
                      ? `Se guardará en ${selectedTournament.name}.`
                    : 'Primero crea o selecciona un campeonato.'}
                </p>
              </div>
            </div>
            <form onSubmit={createTeam} className="form-row">
              <label className="visually-hidden" htmlFor="team-name">
                Nombre del equipo
              </label>
              <input
                id="team-name"
                value={teamName}
                onChange={(event) => setTeamName(event.target.value)}
                placeholder="Ej. Los Tigres"
                maxLength={80}
                required
                disabled={!selectedTournament || draw !== null || drawLoading || saving}
              />
              <button
                type="submit"
                disabled={!selectedTournament || draw !== null || drawLoading || saving}
              >
                Agregar
              </button>
            </form>
          </article>

          <article className={`panel form-panel ${!selectedTeam ? 'panel-disabled' : ''}`}>
            <div className="panel-heading">
              <span className="number-badge">03</span>
              <div>
                <h2>Registrar jugador</h2>
                <p>
                  {selectedTeam
                    ? `Jugador de ${selectedTeam.name}. El número no se puede repetir en el equipo.`
                    : 'Primero selecciona un equipo.'}
                </p>
              </div>
            </div>
            <form onSubmit={createPlayer} className="player-form">
              <div className="player-inputs">
                <label>
                  Nombre del jugador
                  <input
                    value={playerName}
                    onChange={(event) => setPlayerName(event.target.value)}
                    placeholder="Ej. Juan Pérez"
                    maxLength={80}
                    required
                    disabled={!selectedTeam || saving}
                  />
                </label>
                <label>
                  Número
                  <input
                    type="number"
                    min="1"
                    max="999"
                    step="1"
                    value={shirtNumber}
                    onChange={(event) => setShirtNumber(event.target.value)}
                    placeholder="10"
                    required
                    disabled={!selectedTeam || saving}
                  />
                </label>
              </div>
              <button
                type="submit"
                className="button-wide"
                disabled={!selectedTeam || saving}
              >
                Guardar jugador
              </button>
            </form>
          </article>
        </section>

        <section className="overview-column" aria-label="Campeonatos registrados">
          <article className="panel overview-panel">
            <div className="section-title">
              <div>
                <p className="eyebrow">TU ORGANIZACIÓN</p>
                <h2>Mis campeonatos</h2>
              </div>
              <span className="count-pill">{tournaments.length}</span>
            </div>

            {tournaments.length === 0 ? (
              <div className="empty-state">
                <span className="empty-icon" aria-hidden="true">
                  +
                </span>
                <strong>Aún no hay campeonatos</strong>
                <p>El primero que crees aparecerá aquí.</p>
              </div>
            ) : (
              <div className="tournament-list">
                {tournaments.map((tournament) => (
                  <button
                    type="button"
                    key={tournament.id}
                    className={`tournament-item ${
                      selectedTournamentId === tournament.id ? 'item-selected' : ''
                    }`}
                    onClick={() => selectTournament(tournament.id)}
                  >
                    <span className="item-icon" aria-hidden="true">
                      ◈
                    </span>
                    <span className="item-copy">
                      <strong>{tournament.name}</strong>
                      <small>
                        {tournament.team_count}{' '}
                        {tournament.team_count === 1 ? 'equipo' : 'equipos'}
                      </small>
                    </span>
                    <span className="item-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                ))}
              </div>
            )}
          </article>

          {selectedTournament && (
            <article className="panel overview-panel">
              <div className="section-title">
                <div>
                  <p className="eyebrow">CAMPEONATO SELECCIONADO</p>
                  <h2>{selectedTournament.name}</h2>
                </div>
                <span className="count-pill">{teams.length}</span>
              </div>

              {teams.length === 0 ? (
                <div className="compact-empty">
                  Todavía no hay equipos. Agrégalos con el formulario.
                </div>
              ) : (
                <div className="team-list">
                  {teams.map((team, index) => (
                    <button
                      type="button"
                      key={team.id}
                      className={`team-item ${
                        selectedTeamId === team.id ? 'item-selected' : ''
                      }`}
                      onClick={() => {
                        setPlayers([])
                        setSelectedTeamId(team.id)
                      }}
                    >
                      <span className="team-number">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="item-copy">
                        <strong>{team.name}</strong>
                        <small>
                          {team.player_count}{' '}
                          {team.player_count === 1 ? 'jugador' : 'jugadores'}
                        </small>
                      </span>
                      <span className="item-chevron" aria-hidden="true">
                        ›
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </article>
          )}

          {selectedTeam && (
            <article className="panel roster-panel">
              <div className="section-title">
                <div>
                  <p className="eyebrow">PLANTILLA DEL EQUIPO</p>
                  <h2>{selectedTeam.name}</h2>
                </div>
                <span className="count-pill">{players.length}</span>
              </div>
              {players.length === 0 ? (
                <div className="compact-empty">
                  Aún no has registrado jugadores para este equipo.
                </div>
              ) : (
                <ul className="player-list">
                  {players.map((player) => (
                    <li key={player.id}>
                      <span className="shirt-number">{player.shirt_number}</span>
                      <span>{player.name}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          )}
        </section>
      </div>

      {selectedTournament && (
        <section className="draw-section" aria-label="Sorteo y partidos">
          <article className="panel draw-panel">
            <div className="draw-panel-heading">
              <div>
                <p className="eyebrow">SIGUIENTE ETAPA</p>
                <h2>Sorteo y partidos de grupos</h2>
                <p className="draw-description">
                  Se sortearán 20 equipos en 4 grupos de 5. Cada equipo jugará
                  una vez contra los otros de su grupo.
                </p>
              </div>
              <span className={`draw-status ${draw ? 'draw-status-done' : ''}`}>
                {draw ? 'Sorteo cerrado' : 'Pendiente'}
              </span>
            </div>

            {drawLoading ? (
              <div className="compact-empty">Consultando el sorteo guardado...</div>
            ) : draw ? (
              <div className="groups-grid">
                {draw.groups.map((group) => (
                  <article className="group-card" key={group.id}>
                    <div className="group-card-heading">
                      <h3>Grupo {group.name}</h3>
                      <span className="count-pill">{group.teams.length} equipos</span>
                    </div>
                    <ol className="group-team-list">
                      {group.teams.map((team) => (
                        <li key={team.id}>
                          <span>{String(team.draw_position).padStart(2, '0')}</span>
                          <strong>{team.name}</strong>
                        </li>
                      ))}
                    </ol>
                    <div className="fixtures-heading">
                      <span>Calendario</span>
                      <small>10 partidos</small>
                    </div>
                    <div className="fixture-rounds">
                      {Array.from({ length: 5 }, (_, roundIndex) => {
                        const roundNumber = roundIndex + 1
                        const roundMatches = group.matches.filter(
                          (match) => match.round_number === roundNumber,
                        )
                        const playingTeamIds = new Set(
                          roundMatches.flatMap((match) => [
                            match.home_team_id,
                            match.away_team_id,
                          ]),
                        )
                        const restingTeam = group.teams.find(
                          (team) => !playingTeamIds.has(team.id),
                        )

                        return (
                          <div className="fixture-round" key={roundNumber}>
                            <div className="fixture-round-heading">
                              <strong>Fecha {roundNumber}</strong>
                              {restingTeam && (
                                <span>Descansa: {restingTeam.name}</span>
                              )}
                            </div>
                            {roundMatches.map((match) => (
                              <div className="fixture" key={match.id}>
                                <span>{match.home_team_name}</span>
                                <small>vs</small>
                                <span>{match.away_team_name}</span>
                              </div>
                            ))}
                          </div>
                        )
                      })}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="draw-start">
                <div>
                  {teams.length === 20 ? (
                    <p>
                      El sorteo genera 4 grupos, 5 fechas por grupo y 40 partidos
                      en total. Una vez realizado, no se puede repetir.
                    </p>
                  ) : (
                    <p>
                      Este campeonato tiene {teams.length} de los 20 equipos
                      necesarios para hacer el sorteo.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="draw-button"
                  onClick={createDraw}
                  disabled={teams.length !== 20 || drawing}
                >
                  {drawing ? 'Realizando sorteo...' : 'Sortear equipos y partidos'}
                </button>
              </div>
            )}
          </article>
        </section>
      )}

      <footer className="app-footer">
        <span>CANCHA · Organiza el juego</span>
        <span>Los datos se guardan en este computador.</span>
      </footer>
    </main>
  )
}

export default App
