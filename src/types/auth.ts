export type UserRole =
  | 'superuser'
  | 'admin'
  | 'coordinator'
  | 'viewer';

export type TournamentRole = 'organiser' | 'participant';

export type AssignableUserRole = Exclude<UserRole, 'superuser'>;
