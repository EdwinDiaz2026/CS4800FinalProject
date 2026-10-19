// Keep invitation links issued before the public welcome page working.
const invite = new URLSearchParams(location.search).get('invite');
if (invite) {
  location.replace(`/signup?${new URLSearchParams({invite})}`);
}
