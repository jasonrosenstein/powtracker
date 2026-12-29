export interface Board {
  name: string
  feedName?: string
  scope?: string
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

export const runBoards: Board[] = [
  ...easternBoards.map(board => ({ ...board, zone: 'America/New_York' })),
  { name: 'Blue Mountain, Ontario', feedName: 'Blue', ids: ['c5f70b63'], identity: 3, zone: 'America/Toronto' },
  { name: 'Tremblant', ids: ['b7cad93e'], identity: 4, zone: 'America/Toronto' },
  { name: 'Winter Park', ids: ['eac3283b'], identity: 5, zone: 'America/Denver' },
  { name: 'Steamboat', ids: ['52670964'], identity: 6, zone: 'America/Denver' },
  { name: 'Deer Valley', ids: ['b7a20021'], identity: 49, zone: 'America/Denver' },
  { name: 'Bear Mountain', ids: ['78bac123'], identity: 57, zone: 'America/Los_Angeles' },
  { name: 'Snow Summit', ids: ['553e5c08'], identity: 58, zone: 'America/Los_Angeles' },
  { name: 'June Mountain', ids: ['1f94daed'], identity: 59, zone: 'America/Los_Angeles' },
  { name: 'Mammoth Mountain', ids: ['ba4944ec'], identity: 60, zone: 'America/Los_Angeles' },
  { name: 'Palisades Tahoe', scope: 'Palisades Tahoe combined', ids: ['fa7bea0b', '86d9955c'], identity: 61, zone: 'America/Los_Angeles' },
  { name: 'Solitude', ids: ['b40e9251'], identity: 65, zone: 'America/Denver' },
  { name: 'Crystal Mountain', ids: ['89f555b5'], identity: 80, zone: 'America/Los_Angeles' },
  { name: 'Arapahoe Basin', ids: ['1e281ff3'], identity: 93, zone: 'America/Denver' },
]
export const boardByResort = new Map(runBoards.flatMap(board => board.ids.map(id => [id, board] as const)))

export function boardUrl(board: Board) {
  return board.domain
    ? `https://www.${board.domain}/the-mountain/mountain-conditions/${board.path ?? 'lift-and-terrain-status.aspx'}`
    : `https://www.mtnpowder.com/feed?resortId=${board.identity}`
}
