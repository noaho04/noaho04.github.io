// Bordered box with a title set into the top edge. Adapted from SRCL (MIT, see LICENSE.md).

import styles from '@components/Card.module.css';

import * as React from 'react';

interface CardProps {
  title?: React.ReactNode;
  children?: React.ReactNode;
}

const Card: React.FC<CardProps> = ({ title, children }) => {
  return (
    <article className={styles.card}>
      <header className={styles.action}>
        <div className={styles.left} aria-hidden="true"></div>
        {title ? <h2 className={styles.title}>{title}</h2> : null}
        <div className={styles.right} aria-hidden="true"></div>
      </header>
      <section className={styles.children}>{children}</section>
    </article>
  );
};

export default Card;
