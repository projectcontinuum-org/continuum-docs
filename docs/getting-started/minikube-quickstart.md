---
sidebar_label: "☸️ Quick Start (minikube)"
sidebar_position: 2
---

# Quick Start with minikube

<Lead>

Run the whole of Continuum on your own computer with one Helm chart. You start a small local Kubernetes cluster
([minikube](https://minikube.sigs.k8s.io/)), install the chart and get one address to open in your browser.
The three example workflows are already in the workbench.

</Lead>

<Badges>
  <Badge color="blue">Kubernetes (minikube)</Badge>
  <Badge color="green">One Helm chart</Badge>
  <Badge color="pink">Demo only</Badge>
</Badges>

:::warning[Demo only]
The installation uses public example passwords. Use it on your own computer only — never expose it to a network and
never store real data or secrets in it.
:::

## What you need

| | Needed |
| --- | --- |
| Docker | Running (Docker Desktop on macOS/Windows, Docker Engine on Linux). On Windows, use WSL 2 and run everything from the WSL terminal. |
| Tools | [minikube](https://minikube.sigs.k8s.io/docs/start/), [kubectl](https://kubernetes.io/docs/tasks/tools/) and [Helm](https://helm.sh/docs/intro/install/) |
| Memory for Docker | 6 GB at the very least, **8 GB recommended** (the stack itself peaks at about 4.6 GB) |
| CPUs and disk | 4 CPUs and about 20 GB of free disk |
| Internet | For the first start only |

## Start it

<Steps>

1. Get the chart, start minikube and install Continuum. The last command waits until everything is ready:

   ```bash
   git clone https://github.com/projectcontinuum-org/continuum-charts.git
   cd continuum-charts

   minikube start --driver=docker --cpus=4 --memory=6144

   helm repo add temporal https://go.temporal.io/helm-charts/
   helm repo add bitnami https://charts.bitnami.com/bitnami
   helm dependency build charts/continuum-infra
   helm dependency build charts/continuum-quickstart

   helm install continuum charts/continuum-quickstart -n continuum --create-namespace --wait --timeout 45m
   ```

2. Keep this command running in a terminal. It connects your computer to Continuum inside the cluster:

   ```bash
   kubectl port-forward svc/continuum-gateway 3002:80 -n continuum
   ```

3. Open **[http://localhost:3002](http://localhost:3002)**. When the workbench asks whether you trust the authors of the files in the workspace, choose **Yes, I trust the authors**.

</Steps>

If port 3002 is already in use, forward another one (for example `4000:80`) and open `http://localhost:4000`.

## What to expect

- **The first start is slow.** Continuum downloads about 5 GB of container images. Plan for **15 to 40 minutes** on an ordinary connection (about 11 minutes on a fast one). After that, a start takes 2 to 3 minutes and works without the internet.
- **It needs about 6 GB of memory** for Docker (8 GB is more comfortable).
- If the install times out, run the same `helm install` command again as `helm upgrade --install`; downloaded images are kept.

To try a workflow, open the `example-workflows` folder in the file explorer on the left, open `AnomalyDetector.cwf` and press **Run**. It needs no internet. `RESTNode.cwf` and `SensorDataPipeline.cwf` call a web API and need internet and a stored credential.

## Stop, start and remove

```bash
minikube stop     # pause the cluster — your workflows and data are kept
minikube start    # continue where you left off (then run the port-forward command again)
```

:::danger[Uninstalling deletes your workflows]
`helm uninstall continuum -n continuum` removes the workbench's home folder, **including the workflows you created**,
and there is no undo. Copy out what you want to keep first (the chart README shows how). Stopping and starting minikube
is safe.
:::

To remove Continuum completely:

```bash
helm uninstall continuum -n continuum
kubectl delete pvc -l app.kubernetes.io/instance=continuum -n continuum   # the remaining database volumes
minikube delete                                                           # the whole local cluster
```

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Pods stay `Pending` or restart with `OOMKilled` | Give Docker at least 8 GB, run `minikube delete` and start again. |
| The page is blank or cannot connect | Check that the port-forward terminal is still open and that `kubectl get pods -n continuum` shows every pod `Running`. |

On **Ubuntu 26.04** (Linux kernel 7.0), the `mosquitto` and `schema-registry` pods can keep crashing because of an
AppArmor profile and a Java container-detection problem in the host. The remedies, and the full list of settings, are in the
[chart README](https://github.com/projectcontinuum-org/continuum-charts#quick-start-with-minikube-first-time-users).

Already know Kubernetes and want to install the infrastructure and platform charts yourself? See [Helm Charts](../deployment/helm-charts.md).
