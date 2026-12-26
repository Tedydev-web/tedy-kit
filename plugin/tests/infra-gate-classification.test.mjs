import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../gates/infra-gate.mjs";
import { join } from "node:path";
import { stateDir } from "../lib/state-dir.mjs";
import { infraInventory } from "./infra-fixtures-for-tests.mjs";

const inventory = infraInventory();
const JENKINS = "https://ci.example.com";
const REFUSED = "refused";
const PROD = "refused on prod";
const NO_RUNNER = /^(?:echo \$\()?(?:pass(?! insert| git push)|kubectl|curl|wget|java)\b/;

const URL_ON_HOST = "http://127.0.0.1:3000/x";
const ON_PROD = {
  R0: [
    "ip -4 -br addr show", "ip a s eth0", "ip route get 10.0.0.1", "ip neigh show dev eth0", "ip rule", "ip addr show $x", "ip route list",
    "ip -n blue addr", "ip -netns blue addr", "ip -f inet a", "ip -rc 1000000 a", "ip -r route get 10.0.0.1",
    'date -u "+%F %T"', "date -Iseconds; date -d yesterday +%F; date -r /srv/a", "date -ud @1700000000", "date --reference /srv/a", "date --rfc-3339 seconds", "date -j -f %Y 2020 +%s", 'date -d "$x days ago" +%F',
    "ss -Htnp state established", "hostname -f", "curl --version", "curl -V", "uptime 2>&1", "uptime >& /dev/null", "uptime | xargs", "ls /srv | xargs -I{} date -d {}",
    "ip r g 10.0.0.1", "ip ro ge 10.0.0.1", "hostname --fqdn", "ls /srv | xargs -i date -r {}",
  ],
  R1: [
    "sudo -n sshd -T -C user=a,host=b,addr=127.0.0.1", "sshd -t", "sudo ufw status verbose", "ufw status numbered", "sudo -n iptables -S DOCKER-USER", "sudo iptables -t nat -L PREROUTING -n -v --line-numbers",
    "ssh-keygen -lf /srv/key.pub", "ssh-keygen -lvf /srv/key.pub", "sudo -n crontab -l -u deploy 2>/dev/null", "tailscale status", "tailscale status --json", "sudo fail2ban-client status sshd", "dpkg -l openssh-server auditd", "command -v certbot 2>/dev/null",
    "last -20 | cut -c1-40 | sort -k1,1 | uniq -c -f3 | sort -rn", "uniq -c -f 1 /srv/a", "uniq -w 10 /srv/a", "sort -t : -k 3 /srv/a", "sort /var/log/*.log",
    "for f in /srv/a /srv/b; do cat $f; done", "if pgrep api; then diff -u /srv/a /srv/b; else exit 1; fi", "zgrep -h x /var/log/a.gz | tr -d ' '",
    "pgrep -fl api; getent passwd deploy; sw_vers; shasum -a 256 /srv/a; cksum /srv/a; od -c /srv/a; jq .x /srv/a.json",
    "sudo -u deploy cut -c1 /srv/a", "timeout -k 1 5 cut -c1 /srv/a", "nice -n 19 sort /srv/a", "ionice -c3 cut -c1 /srv/a", "/usr/bin/cut -c1 /srv/a", "(cut -c1 /srv/a)", "! pgrep api", 'n=3; cut -c$n "${n}"', "echo A=1; cut -c1 /srv/a",
    `curl -sS -m 10 -o /dev/null -w "%{http_code}" ${URL_ON_HOST}`, `curl -sI --max-time 5 -H "Accept: text/plain" ${URL_ON_HOST}`, `uptime; curl -s ${URL_ON_HOST}`, `curl -sXGET -m10 ${URL_ON_HOST}`,
    `curl -sg -D - -r 0-99 -A me -e http://a.example -b a=1 -u a:b --retry 2 ${URL_ON_HOST}`, "curl -s localhost:3000/health", "curl -s 'http://[::1]:3000/x?a=1&b=2'",
    "curl -s https://api.cloudflare.com/client/v4/ips", `curl -s ${JENKINS}/api/json`,
    "env", "sudo env -0", "uptime; env", "env -u A", "printenv", "ls /srv | xargs cat", "find $x -newer $y", 'journalctl -u $x --since "$y" -n 5', "grep '<>' /srv/a", "cat <> /dev/tcp/127.0.0.1/80",
    "/usr/bin/env", "/usr/local/bin/cut -c1 /srv/a", "command -V x", "sort -V /srv/a", 'ssh-keygen -lf "/srv/a b.pub"', "cat <> /dev/udp/127.0.0.1/80",
    'for f in /srv/a /srv/b; do echo "== $f"; ssh-keygen -lf "$f"; done', 'crontab -u "$x" -l', 'getent passwd "$x"', 'iptables -t "$x" -L',
  ],
  P: [
    ...["-X POST", "-X PUT", "-X PATCH", "-sXPOST", "-s --data-raw a=1", "-K /srv/x", "-s $x", "-s -X POST -A -XGET", "-s -X POST -A -sXGET", "-s -X POST -e --request=GET", "-s -H @/srv/x", "-s -b /srv/x", "-s -w @/srv/x", '-s -w "$x"', "-s -A 'a\nDELETE /x'", "-s -c /etc/x", "-s --cookie-jar /etc/x", "-s --trace /etc/x", "-s --stderr /etc/x", "-s --hsts /etc/x", "-s -Q x", "-sG"].map((words) => `uptime; curl ${words} ${URL_ON_HOST}`),
    ...["gopher://127.0.0.1:6379/_FLUSHALL", "GOPHER://127.0.0.1:6379/_FLUSHALL", "gopher:/127.0.0.1:6379/_FLUSHALL", "[g-g]opher://127.0.0.1:6379/_FLUSHALL", "g{o,o}pher://127.0.0.1:6379/_FLUSHALL", "dict:/127.0.0.1:6379/FLUSHALL", "telnet://127.0.0.1:6379", "dict.example.com/x", "file:///srv/x", "http://127.0.0.1:3000/$x"].map((address) => `curl -s '${address}'`),
    `curl -s ${URL_ON_HOST} gopher://127.0.0.1:6379/_FLUSHALL`, "curl https://api.cloudflare.com/client/v4/ips gopher://127.0.0.1:6379/_FLUSHALL",
    `uptime; wget ${URL_ON_HOST}`, `wget -qO- ${URL_ON_HOST}`, `wget ${JENKINS}/api/json`,
    "ip link set eth0 down", "ip link s eth0 down", "ip l s eth0 down", "ip addr add 10.0.0.2/24 dev eth0", "ip addr flush dev eth0", "ip route restore", "ip -batch /srv/x", "ip --batch /srv/x", "ip -b /srv/x", "ip netns exec blue reboot", "ip $x", "ip -$x",
    "ip -fam inet li set eth0 down", "ip --family inet l set eth0 down", "ip --netns blue l set eth0 down", "ip -lo 3 li set eth0 down", "ip -rcv 1000 li set eth0 down",
    "hostname other", "hostname -F/srv/name", "hostname --file=/srv/name", "hostname -b", "hostname --boot",
    "date -s 2020-01-01", "date -us2020-01-01", "date --set=2020-01-01", "date 010100002020", "date $x", "date -$x",
    "ss -K dst 10.0.0.1", "ss -tnK dst 10.0.0.1", "ss --kill dst 10.0.0.1", "ss -D /etc/x", "ss --diag=/etc/x", "ss -tn $x", "ss -$x",
    ...["rotate", "fl", "rel", "se", "sm", "syn", "up"].map((option) => `journalctl --${option}`), "journalctl $x", "find /srv -type f $x", "find /srv -$x", "find {/srv,-delete}",
    "sort --compress-program=/srv/x /srv/a", "sort $x /srv/a", "sort -$x /srv/a", "sort /srv/a$x", "sort {-o,/etc/x} /srv/a", "sort `cat /srv/x`", "sort *",
    "uniq $x", "uniq /srv/*", "uniq /srv/a?", "uniq /srv/a{,.bak}", "uniq --count /srv/a",
    "ls /srv/a /srv/b | xargs uniq", "echo set eth0 down | xargs ip link", "echo other | xargs hostname", "echo /srv -delete | xargs find", "echo reboot | xargs nice", "echo reboot | xargs env",
    "PATH=/srv/bin cut -c1 /srv/a", "PATH=/srv/bin; cut -c1 /srv/a", "x=1 PATH=/srv/bin; cut -c1 /srv/a", "for PATH in /srv/bin; do cut -c1 /srv/a; done", "printf -v PATH /srv/bin; cut -c1 /srv/a", "x=1 cut -c1 /srv/a",
    "env -S 'rm -rf /srv'", "env --split-string='rm -rf /srv'", "env -iS'touch /etc/x' uptime", "env -S 'touch /etc/x' uptime", "flock /srv/lock env",
    "/usr/bin/time -o /etc/x uptime", "time --output=/etc/x uptime", "strace -o /etc/x uptime", "watch uptime ';' reboot", "flock /srv/lock cut -c1 /srv/a", "./cut /srv/a", "/srv/bin/cut /srv/a", "exec -a pkill pgrep -x api",
    "[ -f /srv/a ] && cat /srv/a", "[[ $x -gt 0 ]]", "{ cut -c1 /srv/a; }", 'cut -c1 "${b:x}"', 'cut -c1 "${!x}"', "cut -c$((x)) /srv/a", 'cut -c"$((x))" /srv/a', "cut -c$[x] /srv/a",
    "sshd -T -f /srv/x", "sshd -D", "ufw disable", "ufw reset", "iptables -F", "iptables -X", "iptables -Z", "iptables -L -Z", "iptables -L -F", "ssh-keygen -lf /srv/a -R host", "ssh-keygen -Rf host", "crontab -l -r", "tailscale down", "tailscale up",
    "fail2ban-client set sshd unbanip 10.0.0.1", "fail2ban-client status sshd unbanip", "dpkg -i /srv/x.deb", "dpkg -r nginx", "dpkg -l --unpack /srv/x.deb", "command certbot renew", "for s in api web; do docker restart $s; done",
    "rsync -a $x /srv/ dev-box:/srv/",
    ...["-X GETx", "-X OPTIONS", "--config /srv/x", "--write-out @/srv/x", "-T /srv/x", "--cookie /srv/x", "-H 'a\\nb'", "-#", '-H "Host: $x"', "-m $x", "-H {a:b,-o/etc/x'{'}", "-H {a:b,-XDELETE,-A'{'}", "-A {a,-da=1,-A\\{}", "-m {3,-o/etc/x,-A'{'}", "-H\r -o /etc/x", "-H\r -sXDELETE", "-H\r -sd1", "-H\u00a0 -sXDELETE", "-A\ufeff -so /etc/x"].map((words) => `curl -s ${words} ${URL_ON_HOST}`),
    ...["ftp.example.com/x", "ldap.example.com/x", "imap.example.com/x", "https://smtp.example.com/x", "localhost:x", "http://127.0.0.1:3000/a\\\\b"].map((address) => `curl -s ${address}`), `curl -s ${URL_ON_HOST} >'&9'`,
    "sort -t\r -o /etc/x /srv/a", "sort -t\f -o/etc/x /srv/a", "sort -t\r --output=/etc/x /srv/a", "sort {-o/etc/x,-t'{'} /srv/a", "sort {'}',-o/etc/x} /srv/a", "sort [ab]", "sort -T /srv/tmp /srv/a", "uniq {/srv/a,/etc/x'{'}", "uniq /srv/a{1..2}",
    "cut() ( for x do rm /srv/a; done ); cut b", "uptime() if true; then for f do rm $f; done; fi; uptime /srv/a", "cat /srv/a | while read l; do echo $l; done",
    "x=' rm b'; timeout 5$x cut -c1 /srv/a", "timeout -k {1,2,rm} 5 cut -c1 /srv/a", "timeout -s {9,5,rm,b} 5 cut -c1 /srv/a", "timeout -k $x 5 cut -c1 /srv/a", "sudo -u $x cut -c1 /srv/a", "sudo -u {root,rm} cut -c1 /srv/a", "sudo -E cut -c1 /srv/a", "nohup cut -c1 /srv/a",
    "cut -c1 $((a=x)) /srv/a", "exit $((a=x))", "for i in $((a=x)); do cut -c1 /srv/a; done", "cut -c1 <<E\n$((a=x))\nE", "echo $[x]; cut -c1 /srv/a", "echo $((a=PATH=5)); cut -c1 /srv/a",
    "printf 'DELETE /x' | tr a a 1<>/dev/tcp/127.0.0.1/80", "exec 3<>/dev/tcp/127.0.0.1/80; env >&3", "cut -c1- /srv/a >'&1'", "cut -c1- /srv/a >\\&2", "cut -c1- /srv/a >> '&'", "env >'&9'",
    "x=PATH; printf -v $x %s /srv/bin; cut -c1 /srv/a", "printf -v 'BASH_CMDS[cut]' %s /srv/x; cut -c1 /srv/a", "printf -vPATH /srv/bin; cut -c1 /srv/a", "path=/srv/bin; cut -c1 /srv/a", "for path in /srv/bin; do cut -c1 /srv/a; done", "path=/srv/bin; curl -s localhost", "_X=1; cut -c1 /srv/a", "X1=1; cut -c1 /srv/a", "PATH=/srv/bin; curl --version", "PATH=/srv/bin; curl -V",
    "ssh-keygen -lf {/srv/a.pub,-D/srv/x.so}", "ssh-keygen -lf $x", "ssh-keygen -E md5 -lf /srv/key.pub", "iptables -t {filter,-Z} -L", "iptables -t $x -L", "sshd -T -C $x", "sshd -T -C {user=root,-E/etc/x}", "getent -s x/y passwd root", "getent passwd $x", "tailscale status --active", "fail2ban-client status -x",
    "ip xfrm s flush", "ip x s deleteall", "ip mptcp l set subflow 3", "ip link se eth0 down", "ip monitor link", "ip netns monitor", "ip -s -{o,b} batch", "ip --{force,batch} batch", "ss -4K dst 10.0.0.1", "ss --disp", "ss --{kill,tcp}", "ss -n -t{K,n}", "ss -tn `cat /srv/x`", 'ss -tn dst "$x"',
    "date @1700000000", "date -ns 2020-01-01", "ss -{J..L} dst 10.0.0.1", "hostname -vF/srv/name", "hostname --{file=name,file=name}", "date -z UTC", "date --d yesterday", "date --{set=2001-01-01,utc}", "date --$x", "date -u -{s2001-01-01,R}", "journalctl --{rotate,utc}", "journalctl --no-pager --{vacuum-size=1M,utc}", "journalctl {_PID=1,_PID=2}",
    "find /srv $x -name y", "find /srv -x{a,b}", "find /srv -depth -{delete,print}", "find /srv -name {one,-delete}", "find /srv -type {f,-delete}",
    ...["--no-run-if-empty find /srv", "--no-run-if-empty date", "--no-run-if-empty hostname", "--no-run-if-empty ip", "--no-run-if-empty ss", "-r date", "-n1 ip route get", "-I% find /srv %", "find /srv"].map((words) => `cat /srv/x | xargs ${words}`), "ls /srv | /usr/bin/xargs date -r", "ls /srv | parallel date -r", "echo rm a | parallel",
    "env --split-string='touch /etc/x' uptime", "env -0S 'rm -rf /srv'", "echo reboot | /usr/bin/xargs env", "/usr/bin/time -ao /etc/x date", "ionice -c{3,rm} cut -c1 /srv/a", "PATH+=:/srv/bin; cut -c1 /srv/a", "ufw reload", "env -a uptime rm /srv/a", "env --argv0 uptime rm /srv/a", "env -a cat rm /srv/a", "/usr/bin/time -a -o /etc/x date", "uptime; strace -o/etc/x -p 1", "uptime; sudo strace -p 1 -o /etc/x", "cut -c1 /srv/a; ssh-agent -a /etc/x",
  ],
  X: ["env $x"],
  [REFUSED]: [`curl -s ${JENKINS}/scriptText`],
  [PROD]: [
    ...["-sX DELETE", "-s -X DELETE -A -XGET", "-so /etc/x", "-so/etc/x", "-sD /etc/x", '-s -w "a%output{/etc/x}"', "-sO", "-s --remote-name-all"].map((words) => `uptime; curl ${words} ${URL_ON_HOST}`),
    "curl -so /etc/x https://api.cloudflare.com/client/v4/ips", `curl -so /etc/x ${JENKINS}/api/json`,
    "uptime; rsync -a /srv/a/ /srv/b/", "uptime; rsync -a --delete /srv/a/ /srv/b/", "rsync -a backup:/srv/ /srv/", "rsync -a --del backup:/srv/ /srv/", "rsync -a --remove-source-files /srv/ dev-box:/srv/", "uptime; scp /srv/a /srv/b", "scp backup:/srv/a /etc/x",
    "journalctl --vacuum-size=1M", "journalctl -n 5 --cursor-file=/etc/x", "find /srv -name x -fprint /etc/x", "find /srv -fls /etc/x", "dd if=/srv/a of=/etc/x",
    "sort -o /etc/x /srv/a", "sort -uo /etc/x /srv/a", "sort --output=/etc/x /srv/a", "uniq /srv/a /etc/x", "uniq - /etc/x", "uniq /srv/a -- -x", "base64 -do /etc/x /srv/a", "base64 --output /etc/x /srv/a",
    "uptime >& /etc/x", "cut -c1 /srv/a >& /etc/x", "sort /srv/a 1<>/etc/x", "cut -c1 /srv/a <> /etc/x", "flock -w 9 /srv/lock tee -a /etc/x", "env -S x tee /etc/x", "env -S x rm -rf /srv", "curl -X POST -d {} https://api.cloudflare.com/client/v4/zones/z/dns_records",
    ...["-o /dev/nullx", "-D /dev/stderr", "--remote-name", "--dump-header /etc/x"].map((words) => `curl -s ${words} ${URL_ON_HOST}`), "cut -c1- /srv/a >/dev/udp/127.0.0.1/80 2>&1",
    "cut -c1 /srv/a; cd . >/etc/x", "uptime; cd . 2>/etc/x", "uptime; popd >/etc/x", "uptime; pushd . >>/etc/x", "cut -c1 /srv/a; cd . <>/etc/x", "cat <> /dev/nullx", "uptime | tee /etc/x",
    "journalctl --vac 1", "journalctl --vacuum-time=1d", "journalctl --vacuum-files=1", "journalctl --cursor-file /etc/x", "sort --o=/etc/x /srv/a", "base64 --o=/etc/x /srv/a",
  ],
};

const ROWS = {
  aws: [
    ["aws sts get-caller-identity", "R0"],
    ["aws ec2 describe-instances --profile shop_aws", "R0"],
    ["aws s3 ls s3://shop-assets", "R0"],
    ["aws configure list", "R0"],
    ["aws amplify list-jobs --app-id d000example --branch-name deploy/prod", "R0"],
    ["aws ec2 terminate-instances --instance-ids i-1 --dry-run", "R0"],
    ["aws secretsmanager get-secret-value --secret-id shop/db --profile dev_aws", "R1"],
    ["aws ssm get-parameter --name /shop/db --with-decryption", "R1"],
    ["aws ssm get-parameter --name /shop/flag", "R1"],
    ["aws ec2 get-password-data --instance-id i-1", "R1"],
    ["aws s3api get-object --bucket b --key k out.bin", "R1"],
    ["aws s3 cp s3://b/k -", "R1"],
    ["aws s3 cp s3://b/k ./local.txt", "R1"],
    ["aws lambda get-function-configuration --function-name api", "R1"],
    ["aws ecs describe-task-definition --task-definition api", "R1"],
    ["aws logs tail /aws/lambda/api", "R1"],
    ["aws configure get region", "R1"],
    ["aws ec2 describe-instance-attribute --instance-id i-1 --attribute userData", "R1"],
    ["aws lambda list-functions", "R1"],
    ["aws cognito-idp describe-user-pool-client --user-pool-id p --client-id c", "R1"],
    ["aws elasticbeanstalk describe-configuration-settings --application-name a", "R1"],
    ["aws batch describe-job-definitions", "R1"],
    ["aws autoscaling describe-launch-configurations", "R1"],
    ["aws appsync list-api-keys --api-id a", "R1"],
    ["aws s3 cp ./a.txt s3://b/a.txt --profile dev_aws", "M"],
    ["aws s3 sync ./dist s3://b --profile dev_aws", "M"],
    ["aws ec2 start-instances --instance-ids i-1 --profile dev_aws", "M"],
    ["AWS_PROFILE=dev_aws aws ec2 start-instances --instance-ids i-1", "M"],
    ["env AWS_PROFILE=dev_aws aws ec2 start-instances --instance-ids i-1", "M"],
    ["aws ec2 start-instances --instance-ids i-1 --profile shop_aws", "P"],
    ["aws ec2 start-instances --instance-ids i-1", "P"],
    ["aws ec2 start-instances --instance-ids i-1 --profile nobody", "P"],
    ["aws iam attach-role-policy --role-name r --policy-arn a --profile dev_aws", "P"],
    ["aws route53 change-resource-record-sets --hosted-zone-id z --change-batch file://c.json --profile dev_aws", "P"],
    ["aws ssm put-parameter --name /shop/db --type SecureString --value pass:projects/shop/db --profile dev_aws", "P"],
    ["aws ssm put-parameter --name /shop/db --type SecureString --value file:///dev/stdin --profile dev_aws", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value hunter2-literal", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value=hunter2-literal", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value file://./db.env", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value file:///home/someone/outside-the-repo/db.env", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value file:///tmp/../tmp/db.env", REFUSED],
    ["aws secretsmanager put-secret-value --secret-id shop/db --secret-string '{\"pw\":\"x\"}'", REFUSED],
    ["aws secretsmanager create-secret --name shop/db --secret-binary fileb://blob.bin", REFUSED],
    ["aws secretsmanager update-secret --secret-id shop/db --cli-input-json '{\"SecretString\":\"x\"}'", REFUSED],
    ["aws kms encrypt --key-id k --plaintext hunter2", REFUSED],
    ["aws secretsmanager put-secret-value --secret-id shop/db --secret-string pass:projects/shop/db", REFUSED],
    ["aws kms encrypt --key-id k --plaintext pass:projects/shop/db", REFUSED],
    ["aws rds modify-db-instance --db-instance-identifier db --master-user-password pass:projects/shop/db", REFUSED],
    ["aws rds modify-db-instance --db-instance-identifier db --master-user-password hunter2", REFUSED],
    ["aws lambda update-function-configuration --function-name api --environment Variables={DB_PW=hunter2}", REFUSED],
    ["aws ecs register-task-definition --family api --container-definitions file://defs.json", REFUSED],
    ["aws ec2 frobnicate-things --profile dev_aws", "P"],
    ["aws myalias", "P"],
    ["aws whoami list-things", "P"],
    ["aws ssm put-parameter --cli-input-json file://p.json --profile dev_aws", REFUSED],
    ["aws ec2 run-instances --cli-input-json file://p.json --profile dev_aws", "P"],
    ["aws ec2 terminate-instances --instance-ids i-1 --profile dev_aws", "D"],
    ["aws s3 rm s3://b/k --profile dev_aws", "D"],
    ["aws s3 rb s3://b", PROD],
    ["aws s3 sync ./dist s3://b --delete --profile dev_aws", "D"],
    ["aws cloudformation delete-stack --stack-name shop", PROD],
    ["aws sts assume-role --role-arn arn:aws:iam::1:role/x --role-session-name s", REFUSED],
    ["aws ecr get-login-password", REFUSED],
    ["aws s3 presign s3://b/k", REFUSED],
    ["aws configure export-credentials", REFUSED],
    ["aws configure get aws_secret_access_key", REFUSED],
    ["aws lambda invoke --function-name api out.json", REFUSED],
    ["aws --endpoint-url https://elsewhere.example s3 ls", REFUSED],
    ["AWS_ENDPOINT_URL=https://elsewhere.example aws s3 ls", REFUSED],
  ],
  amplify: [
    ["aws amplify list-apps", "R1"],
    ["aws amplify get-app --app-id d000example", "R1"],
    ["aws amplify get-branch --app-id d000example --branch-name deploy/prod", "R1"],
    ["aws amplify get-job --app-id d000example --branch-name deploy/prod --job-id 7", "R1"],
    ["aws amplify start-job --app-id d000example --branch-name deploy/dev --job-type RELEASE --profile dev_aws", "P"],
    ["aws amplify update-branch --app-id d000example --branch-name deploy/dev --enable-auto-build --profile dev_aws", "M"],
    ["aws amplify delete-branch --app-id d000example --branch-name deploy/dev", PROD],
    ["aws amplify get-artifact-url --artifact-id a", REFUSED],
  ],
  ssh: [
    ["ssh -V", "R0"],
    ["ssh -G prod-box", "R0"],
    ["ssh dev-box uptime", "R0"],
    ["ssh -p 2222 deploy@dev-box df -h", "R0"],
    ["ssh prod-box 'docker ps'", "R0"],
    ["ssh prod-box 'cat /srv/app/.env'", "R1"],
    ["ssh prod-box printenv", "R1"],
    ["ssh dev-box 'docker restart api'", "M"],
    ["ssh prod-box 'docker restart api'", "P"],
    ["ssh unknown-box 'docker restart api'", "P"],
    ["ssh prod-box claude --version", "R0"],
    ["ssh dev-box python3 -V", "R0"],
    ["ssh dev-box ./deploy.sh --version", "M"],
    ["ssh dev-box 'claude --version --foo'", "M"],
    ["ssh dev-box claude -v", "M"],
    ["ssh dev-box rm --version", "D"],
    ["ssh dev-box 'cd /srv && docker compose up -d'", "P"],
    ["ssh dev-box 'rm -rf /srv/data'", "D"],
    ["ssh prod-box 'docker system prune -a --volumes'", PROD],
    ["ssh dev-box", "P"],
    ["ssh dev-box 'ssh prod-box \"docker restart api\"'", "P"],
    ["ssh dev-box \"ssh dev-box 'ssh dev-box uptime'\"", "R0"],
    ["ssh a \"ssh b 'ssh c ssh d uptime'\"", "X"],
    ["ssh dev-box bash -s < deploy.sh", "X"],
    ["ssh -o ProxyCommand=nc dev-box uptime", "X"],
    ["ssh -L 5432:db:5432 prod-box", REFUSED],
    ["scp prod-box:/srv/app/.env .", "R1"],
    ["scp ./build.tgz dev-box:/tmp/", "M"],
    ["rsync -av ./dist/ prod-box:/srv/www/", PROD],
    ["rsync -av --delete ./dist/ dev-box:/srv/www/", "D"],
    ["rsync -av --del ./dist/ dev-box:/srv/www/", "D"],
    ["rsync -avz --remove-sent-files prod-box:/srv/a .", PROD],
    ...["-P 22"].map((words) => [`scp ./a prod-box:/srv/a ${words}`, PROD]),
    ...["-e ssh", "-T /tmp", "--temp-dir /tmp"].map((words) => [`rsync -av ./a prod-box:/srv/a ${words}`, PROD]),
  ],
  "a host": [
    ...Object.entries(ON_PROD).flatMap(([expected, remotes]) => remotes.map((remote) => [`ssh prod-box '${remote.replaceAll("'", "'\\''")}'`, expected])),
    ["ssh dev-box 'uptime; rsync -a --delete /srv/a/ /srv/b/'", "D"],
    ["ssh dev-box 'sort -o /srv/b /srv/a'", "M"],
    ["ssh dev-box 'uptime; wget http://127.0.0.1:3000/x'", "M"],
    ["ssh dev-box 'scp /srv/a prod-box:/srv/a'", PROD],
    ["ssh dev-box 'uptime; rsync -a --delay-updates /srv/a /srv/b'", "M"],
  ],
  jenkins: [
    [`curl ${JENKINS}/api/json`, "R0"],
    [`curl -su me:tok ${JENKINS}/api/json`, "R1"],
    [`curl -X get ${JENKINS}/api/json`, "R0"],
    [`curl --url=${JENKINS}/job/Other/build -X POST`, "P"],
    ...["z", "h", "Q"].map((letter) => [`curl -sd a=1 -${letter} -G ${JENKINS}/job/Other/build`, "P"]),
    [`curl -sX POST ${JENKINS}/job/Other/build`, "P"],
    [`curl -sXPOST ${JENKINS}/job/Other/build`, "P"],
    [`curl -sda=1 ${JENKINS}/job/Other/build`, "P"],
    [`curl -#XPOST ${JENKINS}/job/Other/build`, "P"],
    [`curl -d -XGET ${JENKINS}/job/Other/build`, "P"],
    [`curl -X DELETE -A -sXGET ${JENKINS}/job/Old`, PROD],
    [`curl -X DELETE ${JENKINS}/job/Old --next -X GET ${JENKINS}/api/json`, PROD],
    [`curl -sH 'Authorization: Basic x' ${JENKINS}/api/json`, "R1"],
    [`curl -HAuthorization:x ${JENKINS}/api/json`, "R1"],
    [`curl -G -d tree=x ${JENKINS}/api/json`, "P"],
    [`curl --data -sXGET ${JENKINS}/job/Other/build`, "P"],
    [`curl -X POST ${JENKINS}/job/Old/x --next -X DELETE ${JENKINS}/job/Old`, PROD],
    [`curl -sGd tree=x ${JENKINS}/api/json`, "R0"],
    [`curl --get -sd tree=x ${JENKINS}/api/json`, "R0"],
    [`curl -sd a=1 -A -G ${JENKINS}/job/Other/build`, "P"],
    [`curl -sGT /srv/x ${JENKINS}/job/Other/build`, "P"],
    [`curl -u me:tok ${JENKINS}/api/json`, "R1"],
    [`curl ${JENKINS}/job/Shop/job/api-promote/lastBuild/consoleText`, "R1"],
    [`curl -X POST '${JENKINS}/job/Shop/job/api-promote/buildWithParameters?PROMOTE_TO=dev&IMAGE_TAG=abc'`, "P"],
    [`curl -X POST ${JENKINS}/job/Other/build`, "P"],
    [`wget --post-data=x ${JENKINS}/job/Other/build`, "P"],
    [`curl -X POST ${JENKINS}/job/Old/doDelete`, PROD],
    [`curl -d 'script=println 1' ${JENKINS}/scriptText`, REFUSED],
    [`curl -X POST ${JENKINS}/manage/script`, REFUSED],
    ["jenkins-cli who-am-i", "R0"],
    ["jenkins list-jobs", "R0"],
    ["jenkins-cli console Shop/api-promote", "R1"],
    ["jenkins-cli get-credentials-as-xml system::system::jenkins _ shop-api-env-dev", "R1"],
    ["jenkins-cli build Shop/api-promote -p PROMOTE_TO=dev -p IMAGE_TAG=abc", "P"],
    ["jenkins-cli update-credentials-by-xml system::system::jenkins _ shop-api-env-dev", "P"],
    ["jenkins last-build Shop/api-promote -p PROMOTE_TO=dev", "R1"],
    ["jenkins update-secret-file shop-api-env-dev", "P"],
    ["jenkins-cli delete-job Shop/old", PROD],
    ["jenkins-cli groovy =", REFUSED],
    ["java -jar jenkins-cli.jar -s https://ci.example.com groovysh", REFUSED],
    ["jenkins-cli -auth me:tok list-jobs", REFUSED],
  ],
  docker: [
    ["docker ps", "R0"],
    ["docker images", "R0"],
    ["docker version", "R0"],
    ["docker context ls", "R0"],
    ["docker compose ps", "R0"],
    ["docker inspect api", "R1"],
    ["docker logs api", "R1"],
    ["docker compose -f stack.yml config", "R1"],
    ["docker exec api env", "P"],
    ["docker -H ssh://dev-box restart api", "M"],
    ["DOCKER_HOST=ssh://prod-box docker restart api", "P"],
    ["docker --context prodctx restart api", "P"],
    ["docker restart api", "P"],
    ["docker -H unix:///var/run/docker.sock restart api", "M"],
    ["docker -H ssh://dev-box compose up -d", "P"],
    ["docker stack deploy -c stack.yml shop", "P"],
    ["docker -H ssh://dev-box secret create db -", "P"],
    ["docker login -u me --password-stdin", "P"],
    ["docker-compose down -v", PROD],
    ["docker system prune -a --volumes", PROD],
    ["docker -H ssh://dev-box volume rm data", "D"],
    ["docker login -u me -p hunter2", REFUSED],
  ],
  kubectl: [
    ["kubectl get pods", "R0"],
    ["kubectl get secrets", "R0"],
    ["kubectl describe deploy api", "R0"],
    ["kubectl apply -f api.yml --dry-run=server", "R0"],
    ["kubectl get secret db -o yaml", "R1"],
    ["kubectl get secret db -oyaml", "R1"],
    ["kubectl get secret db --template={{.data.password}}", "R1"],
    ["kubectl get secret/db -o yaml", "R1"],
    ["kubectl get pods,secrets -o yaml", "R1"],
    ["kubectl get secrets -ojsonpath={.items}", "R1"],
    ["kubectl get all -o yaml", "R1"],
    ["kubectl logs api", "R1"],
    ["kubectl exec -it api -- sh", "R1"],
    ["kubectl --context dev apply -f api.yml", "P"],
    ["kubectl apply -f api.yml", "P"],
    ["kubectl rollout restart deploy/api", "P"],
    ["kubectl delete pod api", PROD],
    ["kubectl drain node-1", PROD],
  ],
  terraform: [
    ["terraform fmt", "R0"],
    ["terraform validate", "R0"],
    ["terraform version", "R0"],
    ["terraform plan", "R1"],
    ["terraform -chdir=infra plan -out=tf.plan", "R1"],
    ["terraform output", "R1"],
    ["terraform state pull", "R1"],
    ["terraform apply tf.plan", "P"],
    ["terraform apply", "P"],
    ["terraform destroy", PROD],
    ["terraform apply -destroy", PROD],
    ["terraform state rm aws_instance.api", PROD],
    ["terraform force-unlock 1234", PROD],
  ],
  ansible: [
    ["ansible-playbook site.yml --syntax-check", "R0"],
    ["ansible all -m ping", "R0"],
    ["ansible-playbook -i hosts site.yml --check --diff", "R1"],
    ["ansible-vault view group_vars/all/vault.yml", "R1"],
    ["ansible-inventory --graph", "R0"],
    ["ansible-inventory --graph --vars", "R1"],
    ["ansible-playbook -i hosts site.yml", "P"],
    ["ansible web -m shell -a 'systemctl restart api'", "P"],
  ],
  dns: [
    ["dig shop.example.com", null],
    ["curl -X POST https://api.cloudflare.com/client/v4/zones/z/dns_records -d '{}'", PROD],
    ["curl -X DELETE https://api.cloudflare.com/client/v4/zones/z/dns_records/r", PROD],
    ["curl -sX DELETE https://api.cloudflare.com/client/v4/zones/z/dns_records/r", PROD],
    ["curl -X DELETE -A -sXGET https://api.cloudflare.com/client/v4/zones/z/dns_records/r", PROD],
  ],
  pass: [
    ["pass", "R0"],
    ["pass ls", "R0"],
    ["pass list", "R0"],
    ["pass --version", "R0"],
    ["pass find shop", "R0"],
    ["pass search .env", "R0"],
    ["pass git log", "R0"],
    ["pass git log --name-only -- projects/shop-api", "R0"],
    ["pass git log --oneline --stat -n 5", "R0"],
    ["pass git ls-files projects/shop-api", "R0"],
    ["pass git ls-files -- projects/shop-api", "R0"],
    ["pass git ls-files -z --full-name projects/shop-api", "R0"],
    ["pass git log --name-only HEAD~3..HEAD -- projects/shop-api 2>&1", "R0"],
    ["pass git status", "R0"],
    ["pass git log --name-only $X -- projects/shop-api", "R1"],
    ["pass git log --name-only {-p,x}", "R1"],
    ["pass git log --name-only [-]p", "R1"],
    ["pass ls projects/shop-api/.env.dev.pass", "R1"],
    ["pass list projects/shop-api", "R1"],
    ["pass show", "R0"],
    ["pass -- -dev.pass", "R1"],
    ["pass -- find projects", "R1"],
    ["pass git show", "R1"],
    ["pass git show HEAD --stat", "R1"],
    ["pass git diff", "R1"],
    ["pass git diff --name-only", "R1"],
    ["pass git log -p", "R1"],
    ["pass git log --patch -- projects/shop-api", "R1"],
    ["pass git log -U1", "R1"],
    ["pass git log --cc", "R1"],
    ["pass git log -Svalue --oneline", "R1"],
    ["pass git log --textconv --name-only", "R1"],
    ["pass git log --output=/tmp/log --name-only", "R1"],
    ["pass git status -v", "R1"],
    ["pass git --no-pager show", "P"],
    ["pass git -c diff.gpg.textconv=cat log", REFUSED],
    ["pass git --git-dir=/tmp/x log -p", "P"],
    ["pass git blame projects/shop-api/.env.dev.pass.gpg", "P"],
    ["pass show projects/shop-api/.env.dev.pass", "R1"],
    ["pass projects/shop-api/.env.dev.pass", "R1"],
    ["pass grep DB_URL", "R1"],
    ["echo $(pass show projects/shop-api/.env.dev.pass)", "R1"],
    ["pass insert projects/new", "P"],
    ["pass generate projects/new 32", "P"],
    ["pass git push", "P"],
    ["pass rm -r projects/old", "D"],
    ["pass -c projects/shop-api/.env.dev.pass", REFUSED],
    ["pass otp mfa/aws", REFUSED],
  ],
  gpg: [
    ["gpg --list-keys", null],
    ["gpg --batch --with-colons --list-secret-keys", null],
    ["gpg -K", null],
    ["gpg --verify release.sig release.tgz", null],
    ["gpg --dearmor -o /tmp/key.gpg", null],
    ["gpg --import /tmp/key.asc", null],
    ["gpg --export -a someone", null],
    ["gpg --recv-keys 0xABCDEF", null],
    ["gpg -e -r someone notes.txt", null],
    ["gpg -ser someone notes.txt", null],
    ["gpg --detach-sign -o x.sig x.tgz", null],
    ["find . -name '*.sig' -exec gpg --verify {} ;", null],
    ["find / -name gpg -type f", null],
    ["find . -name '*.md' -exec grep -l gpg {} ;", null],
    ["gpg --show-keys /tmp/key.asc", null],
    ["gpg --list-packets /tmp/key.asc", null],
    ["command -v gpg", null],
    ["command -V gpg2", null],
    ["builtin command -pv gpg", null],
    ["command -v gpg >/dev/null && echo found", null],
    ["if command -v gpg >/dev/null; then echo found; fi", null],
    ["timeout 5 command -v gpg", null],
    ["node plugin/scripts/verify-secret.mjs init", null],
    ["node plugin/scripts/verify-secret.mjs set verify/pin --from /tmp/pin.txt", null],
    ["node plugin/scripts/verify-secret.mjs run --file PIN_FILE=verify/pin -- node helper.mjs", null],
    ["env -u command -v gpg -d store/entry.gpg", REFUSED],
    ["time -o command -v gpg -d store/entry.gpg", REFUSED],
    ["strace -o command -v gpg store/entry.gpg", REFUSED],
    ["xargs -I command -v gpg -d store/entry.gpg", REFUSED],
    ["command -v gpg && gpg -d store/entry.gpg", REFUSED],
    ["command gpg -d store/entry.gpg", REFUSED],
    ["command -p gpg store/entry.gpg", REFUSED],
    ["command env -v gpg -d store/entry.gpg", REFUSED],
    ["env -v gpg -d store/entry.gpg", REFUSED],
    ["find store -name '*.gpg' -execdir gpg -d {} ;", REFUSED],
    ["unbuffer gpg -d store/entry.gpg", REFUSED],
    ["gpg --show-session-key --list-packets store/entry.gpg", REFUSED],
    ["gpg --with-fingerprint /tmp/key.asc", REFUSED],
    ["gpg --export-secret-ssh-key personal-verify", REFUSED],
    ["gpg --send-keys 0xABCDEF", REFUSED],
    ["gpg --tofu-policy bad 0xABCDEF", REFUSED],
    ["gpg --quick-add-key 0xABCDEF", REFUSED],
    ["gpg -d store/entry.gpg", REFUSED],
    ["gpg --decrypt store/entry.gpg", REFUSED],
    ["gpg2 -qd store/entry.gpg", REFUSED],
    ["gpg --batch --quiet --decr store/entry.gpg", REFUSED],
    ["gpg --decrypt-files store/a.gpg store/b.gpg", REFUSED],
    ["gpg store/entry.gpg", REFUSED],
    ["gpg --batch --yes -o /tmp/out store/entry.gpg", REFUSED],
    ["gpg --list-keys --decrypt store/entry.gpg", REFUSED],
    ["cat store/entry.gpg | gpg -d", REFUSED],
    ["timeout 5 gpg -d store/entry.gpg", REFUSED],
    ["echo store/entry.gpg | xargs gpg -d", REFUSED],
    ["env GNUPGHOME=/tmp/g gpg -d store/entry.gpg", REFUSED],
    ["/usr/bin/gpg -d store/entry.gpg", REFUSED],
    ["bash -c 'gpg -d store/entry.gpg'", REFUSED],
    ["find store -name '*.gpg' -exec gpg -d {} ;", REFUSED],
    ["gpg --export-secret-keys -a", REFUSED],
    ["gpg --export-secret-subkeys", REFUSED],
    ["gpg --batch --passphrase '' --quick-generate-key personal-verify", REFUSED],
    ["gpg --full-generate-key", REFUSED],
    ["gpg --delete-secret-keys personal-verify", REFUSED],
    ["gpg --delete-keys personal-verify", REFUSED],
    ["gpg --edit-key personal-verify", REFUSED],
    ["gpg --passwd personal-verify", REFUSED],
  ],
  "curl and wget": [
    ["curl https://example.org/api", null],
    ["wget https://example.org/file.tgz", null],
  ],
  "wrappers and forms": [
    ["/usr/local/bin/aws s3 rm s3://b/k --profile dev_aws", "D"],
    ["sudo -u deploy docker restart api", "P"],
    ["timeout 30 aws s3 rm s3://b/k", PROD],
    ["echo k | xargs aws s3 rm", PROD],
    ["find . -name '*.txt' -exec aws s3 rm {} ;", "P"],
    ["bash -c 'aws s3 rm s3://b/k'", PROD],
    ["eval \"aws s3 ls\"", "X"],
    ["ls -la && git status", null],
    ["npm test", null],
  ],
};

const X_CAUSE = {
  "ssh a \"ssh b 'ssh c ssh d uptime'\"": /^tedy infra gate: the gate cannot check this command: on a: .*ssh nested more than \d+ deep\. Rewrite it/,
  "ssh -o ProxyCommand=nc dev-box uptime": /^tedy infra gate: the gate cannot check this command: an ssh -o option that runs a command\. Rewrite it/,
};

const classOf = (verdict) => (verdict === null ? null : verdict.allow ? "R0" : /both refuse it on a prod-tier or unknown target/.test(verdict.reason) ? PROD : /refused in every form/.test(verdict.reason) ? REFUSED : verdict.cls);

for (const [tool, rows] of Object.entries(ROWS)) {
  for (const [command, expected] of rows) {
    test(`${tool}: ${command} is ${expected ?? "not an infra command"}`, () => {
      assert.equal(classOf(evaluate(command, "/", inventory)), expected);
    });
  }
}

test("every refusal outside R0 names the runner form or says it is refused everywhere", () => {
  for (const rows of Object.values(ROWS)) {
    for (const [command, expected] of rows) {
      const verdict = evaluate(command, "/", inventory);
      if (!verdict || verdict.allow) continue;
      if (expected === PROD) assert.match(verdict.reason, /Draft the exact command and its preview for the user to run by hand/, command);
      else if (expected === REFUSED) assert.match(verdict.reason, /refused in every form, the runner included/, command);
      else if (expected === "X") assert.match(verdict.reason, X_CAUSE[command] ?? /code the gate cannot read/, command);
      else if (/^pass (?:insert|git push)\b/.test(command)) assert.match(verdict.reason, /infra-run\.mjs input <map>\/<environment> -- pass insert|`git -C <pass store> push` as a plain command/, command);
      else if (NO_RUNNER.test(command)) assert.match(verdict.reason, /infra-run\.mjs has no path for/, command);
      else assert.match(verdict.reason, new RegExp(`infra-run\\.mjs ${expected === "R1" ? "read" : "run"} <map>/<environment> -- `), command);
      if ((expected === "P" || expected === "D") && !NO_RUNNER.test(command) && !/^pass (?:insert|git push)\b/.test(command)) assert.match(verdict.reason, /infra-run\.mjs preview <map>\/<environment> -- .*--preview <hash>/s, command);
    }
  }
});

test("the suggested runner line is the command as it was typed, and a prod refusal says what the command does", () => {
  for (const [front, typed] of [["", "ssh prod-box 'uptime; cat /srv/a'"], ["timeout 9 ", 'ssh -o ControlPath=$HOME/.ssh/s prod-box "cut -c1 $x | sort"'], ["SSH_ASKPASS=/usr/bin/ssh-askpass ", "ssh prod-box last"], ["AWS_PROFILE=shop_aws ", "aws ecs update-service --cluster a --service b"], ["AWS_PROFILE=dev_aws ", "aws logs tail /x"], ["DOCKER_CONFIG=/srv/docker ", "docker compose -f 'a b.yml' up"], ["sudo -u ssh ", "ssh prod-box 'cut -c1 a'"], ['SSH_AUTH_SOCK="/tmp/ssh x" ', "ssh prod-box 'cut -c1 a'"], ["", "ssh"]]) {
    assert.equal(evaluate(`${front}${typed}`, "/", inventory).reason.match(/ (?:read|run) <map>\/<environment> -- ([^`]*)`/)[1], typed);
  }
  assert.match(evaluate('"aws" logs tail /x', "/", inventory).reason, / -- aws logs tail \/x`/);
  assert.match(evaluate("ssh prod-box 'sort -o /etc/x /srv/a'", "/", inventory).reason, /is a host file edit on host prod-box, tier prod \(sort as written here writes a file on the host\)/);
});

test("a secret value flag accepts only a pass: entry or a file the runner made, and the refusal never repeats the value", () => {
  const runnerFile = join(stateDir(), "infra-secrets", "run-abc", "value");
  assert.equal(classOf(evaluate(`aws ssm put-parameter --name /shop/db --value file://${runnerFile}`, "/", inventory)), "P");
  assert.equal(classOf(evaluate(`aws ssm put-parameter --name /shop/db --value file://${join(stateDir(), "infra-secrets-other", "value")}`, "/", inventory)), REFUSED);
  assert.equal(classOf(evaluate(`aws ssm put-parameter --name /shop/db --value file://${join(stateDir(), "infra-secrets", "..", "value")}`, "/", inventory)), REFUSED);
  const literal = evaluate("aws ssm put-parameter --name /shop/db --value hunter2-literal-xyz", "/", inventory);
  assert.doesNotMatch(literal.reason, /hunter2-literal-xyz/);
  assert.match(literal.reason, /name the mapped pass entry as --value pass:<entry>/);
  assert.match(evaluate("aws ssm put-parameter --name /shop/db --value file:///dev/stdin", "/", inventory).reason, /child stdin is a socket/);
});

test("a raw pass insert names the runner input form, and a raw pass git push names the plain git push git-gate asks for", () => {
  const insert = evaluate("pass insert -m projects/shop-api/.env.dev.pass", "/", inventory);
  assert.match(insert.reason, /infra-run\.mjs input <map>\/<environment> -- pass insert -m projects\/shop-api\/\.env\.dev\.pass/);
  assert.match(insert.reason, /fills? (?:it|the file) in (?:their|your) own editor/);
  const push = evaluate("pass git push", "/", inventory);
  assert.match(push.reason, /run `git -C <pass store> push` as a plain command of its own; git-gate holds it for one-way \[AP-<8hex>\] approval/);
});

test("a pass read that can decrypt an entry names the name-only listing that is left, dotfile entries included", () => {
  for (const command of ["pass ls projects/shop-api", "pass show projects/shop-api/.env.dev.pass", "pass git show HEAD", "pass git log -p"]) {
    const verdict = evaluate(command, "/", inventory);
    assert.equal(verdict.cls, "R1", command);
    assert.match(verdict.reason, /prints? (?:a secret value|decrypted entries)/, command);
    assert.match(verdict.reason, /list entry names, dotfile entries included, with `pass git ls-files <folder>`/, command);
  }
  assert.match(evaluate("pass git diff", "/", inventory).reason, /`pass git log --name-only -- <folder>`/);
});

test("a gpg refusal names the route that is left: verify-secret.mjs run for a value, the user's own terminal for key work, a named command for the bare form", () => {
  const reason = (command) => evaluate(command, "/", inventory).reason;
  assert.match(reason("gpg -d store/entry.gpg"), /prints a secret.*verify-secret\.mjs run/);
  assert.match(reason("gpg --export-secret-keys"), /prints a secret.*verify-secret\.mjs run/);
  assert.match(reason("gpg --delete-secret-keys personal-verify"), /makes, changes, deletes or publishes a key.*the user's own terminal/);
  assert.match(reason("gpg store/entry.gpg"), /names no command.*decrypts.*name the command/);
  for (const command of ["gpg -d store/entry.gpg", "gpg --edit-key personal-verify", "gpg store/entry.gpg"]) assert.doesNotMatch(reason(command), /infra-run\.mjs (?:read|run|preview)/, command);
});

test("pass:<entry> is accepted only on ssm put-parameter --value, the one flag the runner substitutes", () => {
  const reason = evaluate("aws secretsmanager put-secret-value --secret-id shop/db --secret-string pass:projects/shop/db", "/", inventory).reason;
  assert.match(reason, /the runner hands a pass entry only to ssm put-parameter --value/);
  assert.doesNotMatch(reason, /--secret-string pass:<entry>/);
});

test("infra-run.mjs input only makes an empty file in the state dir, so it runs with no prompt, like preview", () => {
  for (const verb of ["input", "preview"]) assert.equal(evaluate(`node /x/plugin/scripts/infra-run.mjs ${verb} shop/prod -- pass insert -m projects/amplify-app/shop/prod/dotenv.pass`, "/", inventory, { settingsFile: "/nonexistent/settings.json" }), null, verb);
});
