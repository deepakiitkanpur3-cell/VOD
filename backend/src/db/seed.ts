import bcrypt from 'bcryptjs';
import { db } from './client';

async function seed() {
  const email = 'admin@iitk.ac.in';
  const password = 'iitk@vod2026';
  const hash = await bcrypt.hash(password, 12);

  const { rows: userRows } = await db.query(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
     RETURNING id`,
    [email, hash]
  );
  const adminId = userRows[0].id;
  console.log(`Seeded admin user: ${email} (id: ${adminId})`);

  const demoVideos = [
    {
      title: 'Introduction to Algorithms — Lecture 1',
      course: 'CS201',
      department: 'Computer Science',
      description: 'Overview of algorithmic thinking, time complexity, and Big-O notation.',
      language: 'English',
      status: 'ready',
      file_size_bytes: 1_240_000_000,
      original_filename: 'intro_algos_lec01.mp4',
    },
    {
      title: 'Data Structures: Trees & Graphs',
      course: 'CS201',
      department: 'Computer Science',
      description: 'Binary search trees, AVL trees, graph representations and traversal algorithms.',
      language: 'English',
      status: 'ready',
      file_size_bytes: 980_000_000,
      original_filename: 'ds_trees_graphs_lec04.mp4',
    },
    {
      title: 'Quantum Mechanics: Wave Functions',
      course: 'PHY301',
      department: 'Physics',
      description: 'Schrödinger equation, probability amplitudes, and measurement postulates.',
      language: 'English',
      status: 'ready',
      file_size_bytes: 1_560_000_000,
      original_filename: 'qm_wavefunctions_lec02.mp4',
    },
    {
      title: 'Linear Algebra: Eigenvalues & Eigenvectors',
      course: 'MA201',
      department: 'Mathematics',
      description: 'Characteristic polynomials, diagonalisation, and applications in PCA.',
      language: 'English',
      status: 'ready',
      file_size_bytes: 1_100_000_000,
      original_filename: 'linalg_eigen_lec06.mp4',
    },
    {
      title: 'Thermodynamics: The Second Law',
      course: 'PHY201',
      department: 'Physics',
      description: 'Entropy, Carnot cycle, and irreversibility in thermodynamic processes.',
      language: 'English + Hindi',
      status: 'transcoding',
      file_size_bytes: 820_000_000,
      original_filename: 'thermo_2nd_law_lec05.mp4',
    },
    {
      title: 'Operating Systems: Process Scheduling',
      course: 'CS301',
      department: 'Computer Science',
      description: 'FCFS, SJF, Round Robin, and priority scheduling algorithms with examples.',
      language: 'English',
      status: 'pending',
      file_size_bytes: null,
      original_filename: null,
    },
  ];

  for (const v of demoVideos) {
    await db.query(
      `INSERT INTO videos
         (title, course, department, description, language, status,
          file_size_bytes, original_filename, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT DO NOTHING`,
      [
        v.title, v.course, v.department, v.description, v.language,
        v.status, v.file_size_bytes, v.original_filename, adminId,
      ]
    );
    console.log(`  Seeded video: ${v.title} [${v.status}]`);
  }

  await db.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
