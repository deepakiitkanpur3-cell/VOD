import bcrypt from 'bcryptjs';
import { db } from './client';

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString();
}

async function seed() {
  const orgName = 'IIT Kanpur';
  const { rows: existingOrg } = await db.query(
    'SELECT id FROM organizations WHERE name = $1',
    [orgName]
  );
  const orgId = existingOrg[0]?.id ?? (
    await db.query('INSERT INTO organizations (name) VALUES ($1) RETURNING id', [orgName])
  ).rows[0].id;

  const email = 'admin@iitk.ac.in';
  const password = 'iitk@vod2026';
  const hash = await bcrypt.hash(password, 12);

  const { rows: userRows } = await db.query(
    `INSERT INTO users (email, password_hash, role, org_id)
     VALUES ($1, $2, 'admin', $3)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
     RETURNING id`,
    [email, hash, orgId]
  );
  const adminId = userRows[0].id;
  console.log(`Seeded admin user: ${email} (id: ${adminId}, org: ${orgName})`);

  const videos = [
    // ── Computer Science ─────────────────────────────────────────────────
    { title: 'Introduction to Algorithms — Lecture 1', course: 'CS201', dept: 'Computer Science', lang: 'English',        status: 'ready',       size: 1_240_000_000, file: 'cs201_lec01.mp4', day: 29 },
    { title: 'Introduction to Algorithms — Lecture 2', course: 'CS201', dept: 'Computer Science', lang: 'English',        status: 'ready',       size: 1_180_000_000, file: 'cs201_lec02.mp4', day: 27 },
    { title: 'Data Structures: Trees & Graphs',        course: 'CS201', dept: 'Computer Science', lang: 'English',        status: 'ready',       size:   980_000_000, file: 'cs201_lec04.mp4', day: 25 },
    { title: 'Data Structures: Hash Tables',           course: 'CS201', dept: 'Computer Science', lang: 'English',        status: 'ready',       size:   870_000_000, file: 'cs201_lec06.mp4', day: 23 },
    { title: 'Operating Systems: Process Scheduling',  course: 'CS301', dept: 'Computer Science', lang: 'English',        status: 'ready',       size: 1_050_000_000, file: 'cs301_lec03.mp4', day: 20 },
    { title: 'Operating Systems: Memory Management',   course: 'CS301', dept: 'Computer Science', lang: 'English',        status: 'ready',       size:   990_000_000, file: 'cs301_lec05.mp4', day: 18 },
    { title: 'Computer Networks: TCP/IP Deep Dive',    course: 'CS401', dept: 'Computer Science', lang: 'English',        status: 'ready',       size: 1_120_000_000, file: 'cs401_lec02.mp4', day: 15 },
    { title: 'Database Systems: Query Optimisation',   course: 'CS401', dept: 'Computer Science', lang: 'English',        status: 'transcoding', size:   830_000_000, file: 'cs401_lec04.mp4', day:  8 },
    { title: 'Machine Learning: Gradient Descent',     course: 'CS501', dept: 'Computer Science', lang: 'English',        status: 'transcoding', size: 1_340_000_000, file: 'cs501_lec01.mp4', day:  3 },
    { title: 'Machine Learning: Neural Networks',      course: 'CS501', dept: 'Computer Science', lang: 'English',        status: 'pending',     size: null,          file: null,              day:  1 },

    // ── Physics ──────────────────────────────────────────────────────────
    { title: 'Quantum Mechanics: Wave Functions',      course: 'PHY301', dept: 'Physics', lang: 'English',               status: 'ready',       size: 1_560_000_000, file: 'phy301_lec02.mp4', day: 28 },
    { title: 'Quantum Mechanics: Schrödinger Eqn',    course: 'PHY301', dept: 'Physics', lang: 'English',               status: 'ready',       size: 1_420_000_000, file: 'phy301_lec03.mp4', day: 26 },
    { title: 'Thermodynamics: The Second Law',         course: 'PHY201', dept: 'Physics', lang: 'English + Hindi',       status: 'ready',       size:   820_000_000, file: 'phy201_lec05.mp4', day: 21 },
    { title: 'Thermodynamics: Carnot Cycle',           course: 'PHY201', dept: 'Physics', lang: 'English + Hindi',       status: 'ready',       size:   760_000_000, file: 'phy201_lec06.mp4', day: 17 },
    { title: 'Electrodynamics: Maxwell\'s Equations',  course: 'PHY401', dept: 'Physics', lang: 'English',               status: 'ready',       size: 1_200_000_000, file: 'phy401_lec01.mp4', day: 12 },
    { title: 'Electrodynamics: Wave Propagation',      course: 'PHY401', dept: 'Physics', lang: 'English',               status: 'transcoding', size:   940_000_000, file: 'phy401_lec02.mp4', day:  5 },

    // ── Mathematics ──────────────────────────────────────────────────────
    { title: 'Linear Algebra: Eigenvalues & Eigenvectors', course: 'MA201', dept: 'Mathematics', lang: 'English',         status: 'ready',       size: 1_100_000_000, file: 'ma201_lec06.mp4', day: 24 },
    { title: 'Linear Algebra: SVD & Applications',    course: 'MA201', dept: 'Mathematics', lang: 'English',             status: 'ready',       size:   980_000_000, file: 'ma201_lec07.mp4', day: 22 },
    { title: 'Probability & Statistics: Bayes Theorem', course: 'MA301', dept: 'Mathematics', lang: 'English',           status: 'ready',       size:   870_000_000, file: 'ma301_lec04.mp4', day: 14 },
    { title: 'Differential Equations: Series Solutions', course: 'MA201', dept: 'Mathematics', lang: 'Hindi',            status: 'transcoding', size:   790_000_000, file: 'ma201_lec09.mp4', day:  6 },

    // ── Electrical Engineering ────────────────────────────────────────────
    { title: 'Signal Processing: Fourier Transform',   course: 'EE301', dept: 'Electrical Engineering', lang: 'English',  status: 'ready',       size: 1_090_000_000, file: 'ee301_lec03.mp4', day: 19 },
    { title: 'Signal Processing: Z-Transform',         course: 'EE301', dept: 'Electrical Engineering', lang: 'English',  status: 'ready',       size:   960_000_000, file: 'ee301_lec04.mp4', day: 13 },
    { title: 'Control Systems: PID Controllers',       course: 'EE401', dept: 'Electrical Engineering', lang: 'English',  status: 'ready',       size: 1_010_000_000, file: 'ee401_lec02.mp4', day:  9 },
    { title: 'VLSI Design: CMOS Fundamentals',         course: 'EE501', dept: 'Electrical Engineering', lang: 'English',  status: 'pending',     size: null,          file: null,              day:  2 },
  ];

  for (const v of videos) {
    await db.query(
      `INSERT INTO videos
         (title, course, department, description, language, status,
          file_size_bytes, original_filename, uploaded_by, org_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`,
      [
        v.title, v.course, v.dept,
        '',
        v.lang, v.status,
        v.size, v.file, adminId, orgId,
        daysAgo(v.day),
      ]
    );
    console.log(`  [${v.status.padEnd(11)}] ${v.title}`);
  }

  console.log(`\nSeeded ${videos.length} videos.`);
  await db.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
