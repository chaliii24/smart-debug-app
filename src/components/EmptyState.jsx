import { Icon } from './Icons.jsx';

export function EmptyState({ icon = 'bug', title, message, action = null, compact = false }) {
  return (
    <div className={`empty-state ${compact ? 'empty-compact' : ''}`}>
      <div className="empty-icon">
        <Icon name={icon} size={compact ? 20 : 26} />
      </div>
      <div>
        <h3>{title}</h3>
        {message ? <p>{message}</p> : null}
      </div>
      {action}
    </div>
  );
}
