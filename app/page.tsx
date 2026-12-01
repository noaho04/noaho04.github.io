import styles from './page.module.css';

import ASCIIBackground from '@components/ASCIIBackground';
import Card from '@components/Card';
import SquareGithubIcon from '@components/SquareGithubIcon';

const NAME = 'noaho';
const GITHUB_URL = 'https://github.com/noaho04';

export default function Page() {
  return (
    <>
      <ASCIIBackground />
      <main className={styles.main}>
        <Card title={NAME}>
          <p>
            Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis
            nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.
          </p>
          <p className={styles.links}>
            <a className={styles.iconLink} href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              <SquareGithubIcon />
              <span>github.com/noaho04</span>
            </a>
          </p>
        </Card>
      </main>
    </>
  );
}
