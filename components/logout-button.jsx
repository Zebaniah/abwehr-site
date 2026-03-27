export default function LogoutButton({ className = "button button-secondary", label = "Log Out" }) {
  return (
    <form action="/api/auth/logout" method="post">
      <button className={className} type="submit">
        {label}
      </button>
    </form>
  );
}
