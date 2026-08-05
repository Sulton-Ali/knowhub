import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Text,
} from '@react-email/components';
import type { ReactElement } from 'react';

import type { PasswordResetEmailProps } from './password-reset.en';

export const passwordResetSubjectRu = 'Сброс пароля KnowHub';

export default function PasswordResetEmailRu({ resetUrl }: PasswordResetEmailProps): ReactElement {
  return (
    <Html lang="ru">
      <Head />
      <Preview>Сброс пароля KnowHub</Preview>
      <Body style={body}>
        <Container style={container}>
          <Heading style={heading}>Сброс пароля</Heading>
          <Text style={text}>
            Мы получили запрос на сброс пароля. Нажмите кнопку ниже, чтобы задать новый пароль.
            Ссылка скоро перестанет действовать.
          </Text>
          <Button href={resetUrl} style={button}>
            Сбросить пароль
          </Button>
          <Text style={footer}>
            Если вы не запрашивали сброс, просто проигнорируйте это письмо.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

const body = { backgroundColor: '#f6f9fc', fontFamily: 'sans-serif' };
const container = { margin: '0 auto', padding: '24px', maxWidth: '480px' };
const heading = { fontSize: '20px', fontWeight: '600', color: '#1a1a1a' };
const text = { fontSize: '14px', lineHeight: '22px', color: '#444' };
const button = {
  backgroundColor: '#2563eb',
  borderRadius: '6px',
  color: '#fff',
  fontSize: '14px',
  fontWeight: '600',
  padding: '12px 20px',
  textDecoration: 'none',
};
const footer = { fontSize: '12px', color: '#888', marginTop: '24px' };
