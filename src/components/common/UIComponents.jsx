import { FaExclamationTriangle } from 'react-icons/fa';

/**
 * Security alert component for displaying informational messages with icons.
 */
export const SecurityAlert = ({ message, icon: IconComponent = FaExclamationTriangle }) => {
    return (
        <div className="security-alert mb-4">
            <div className="d-flex align-items-center">
                <IconComponent className="me-2 security-alert-icon" aria-hidden="true" />
                <span className="security-alert-text">{message}</span>
            </div>
        </div>
    );
};
