export interface Board {
  name: string
  ids: string[]
  domain?: string
  path?: string
  identity: number
  zone: string
}

const easternBoards: Omit<Board, 'zone'>[] = [
  { name: 'Stowe', ids: ['1688ce1f'], domain: 'stowe.com', path: 'terrain-and-lift-status.aspx', identity: 18 },
  { name: 'Okemo', ids: ['f6908eab'], domain: 'okemo.com', identity: 13 },
  { name: 'Attitash', ids: ['513237f9'], domain: 'attitash.com', identity: 22 },
  { name: 'Mount Sunapee', ids: ['8107ea0d'], domain: 'mountsunapee.com', identity: 11 },
  { name: 'Whitetail', ids: ['97655053'], domain: 'skiwhitetail.com', identity: 27 },
  { name: 'Seven Springs', ids: ['58ebc983'], domain: '7springs.com', identity: 39 },
  { name: 'Roundtop', ids: ['67139981'], domain: 'skiroundtop.com', identity: 26 },
  { name: 'Liberty', ids: ['6fab99ca'], domain: 'libertymountainresort.com', identity: 25 },
  { name: 'Laurel Mountain', ids: ['c4e2d22a'], domain: 'laurelmountainski.com', identity: 41 },
  { name: 'Hidden Valley (PA)', ids: ['04a5001a'], domain: 'hiddenvalleyresort.com', identity: 40 },
  { name: 'Crotched Mountain', ids: ['414efa2c'], domain: 'crotchedmtn.com', identity: 24 },
  { name: 'Mount Snow', ids: ['74dd4473'], domain: 'mountsnow.com', identity: 21 },
  { name: 'Wildcat', ids: ['0df6f263'], domain: 'skiwildcat.com', identity: 23 },
  { name: 'Hunter', ids: ['0220b917'], domain: 'huntermtn.com', path: 'lift-and-terrain-status', identity: 20 },
  { name: 'Stratton', ids: ['29d4f325', '856ac5fd'], identity: 1 },
  { name: 'Snowshoe', ids: ['1facaf3d'], identity: 2 },
  { name: 'Sugarbush', ids: ['51088afb'], identity: 70 },
]

export const runBoards = easternBoards.map(board => ({ ...board, zone: 'America/New_York' }))
export const boardByResort = new Map(runBoards.flatMap(board => board.ids.map(id => [id, board] as const)))

export function boardUrl(board: Board) {
  return board.domain
    ? `https://www.${board.domain}/the-mountain/mountain-conditions/${board.path ?? 'lift-and-terrain-status.aspx'}`
    : `https://www.mtnpowder.com/feed?resortId=${board.identity}`
}
