import gnomodRaw from '../../gno/r/cocvn157/sealedauction/gnomod.toml?raw';
import typesRaw from '../../gno/r/cocvn157/sealedauction/types.gno?raw';
import realmRaw from '../../gno/r/cocvn157/sealedauction/sealedauction.gno?raw';
import renderRaw from '../../gno/r/cocvn157/sealedauction/render.gno?raw';
import testRaw from '../../gno/r/cocvn157/sealedauction/sealedauction_test.gno?raw';

export interface GnoSourceFile {
  filename: string;
  path: string;
  role: string;
  content: string;
}

export const GNO_SOURCE_FILES: GnoSourceFile[] = [
  {
    filename: 'gnomod.toml',
    path: 'gno/r/cocvn157/sealedauction/gnomod.toml',
    role: 'Gno 0.9 realm module manifest',
    content: gnomodRaw,
  },
  {
    filename: 'types.gno',
    path: 'gno/r/cocvn157/sealedauction/types.gno',
    role: 'AuctionRound, BidCommit, AuditEntry, snapshot views & overflow-safe math',
    content: typesRaw,
  },
  {
    filename: 'sealedauction.gno',
    path: 'gno/r/cocvn157/sealedauction/sealedauction.gno',
    role: 'Commit-reveal SHA-256 seal, Vickrey clearing, bond forfeiture & CEI pull claims',
    content: realmRaw,
  },
  {
    filename: 'render.gno',
    path: 'gno/r/cocvn157/sealedauction/render.gno',
    role: 'Deterministic gnoweb Render(path) router (/, round/:id, audit, safety)',
    content: renderRaw,
  },
  {
    filename: 'sealedauction_test.gno',
    path: 'gno/r/cocvn157/sealedauction/sealedauction_test.gno',
    role: 'Gno v1.8.0 unit tests for commit-reveal, forfeit, tie-break, reserve fallback & MITM',
    content: testRaw,
  },
];
