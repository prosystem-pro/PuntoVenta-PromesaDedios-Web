import { Component, OnInit, OnDestroy, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CocinaServicio } from '../../Servicios/cocina.service';
import { CocinaPedido, CocinaProducto } from '../../Modelos/cocina.modelo';
import { AlertaServicio } from '../../Servicios/alerta.service';
import { Entorno } from '../../Entorno/Entorno';

@Component({
    selector: 'app-cocina',
    standalone: true,
    imports: [CommonModule],
    templateUrl: './cocina.html',
    styleUrl: './cocina.css'
})
export class Cocina implements OnInit, OnDestroy {
    private servicio = inject(CocinaServicio);
    private servicioAlerta = inject(AlertaServicio);

    colorSistema = Entorno.ColorSistema;

    pedidos = signal<CocinaPedido[]>([]);
    cargando = signal(false);
    // CodigoCocinaPedido que se está atendiendo (para deshabilitar su botón)
    procesando = signal<number | null>(null);

    // Audio para el timbre de mostrador (se crea en el primer toque; requiere gesto del usuario).
    private audioCtx?: AudioContext;

    // IDs de pedidos conocidos (para detectar los nuevos y sonar la alerta automática).
    private idsConocidos = new Set<number>();
    private primeraCargaCocina = true;

    /**
     * Botón de bocina de una tarjeta: suena el timbre de mostrador en cocina y avisa al
     * mesero (el API registra la fecha; "Venta en mesa" pinta la mesa en verde ~20s).
     * Para ventas de ventanilla sin mesa, el API responde éxito sin actualizar nada.
     */
    tocarTimbre(p?: CocinaPedido): void {
        this.reproducirTimbre();
        const id = p?.CodigoCocinaPedido;
        if (id != null) {
            this.servicio.avisarMesero(id).catch(() => { /* no crítico: el sonido ya avisó en cocina */ });
        }
    }

    /**
     * Toca un timbre de mostrador ("ding-ding") sintetizado con Web Audio, sin archivo
     * externo. El AudioContext requiere un gesto del usuario; la alerta automática
     * (pedido nuevo) solo suena una vez que hubo alguna interacción en la pantalla.
     */
    private reproducirTimbre(): void {
        try {
            const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
            if (!Ctx) return;
            if (!this.audioCtx) this.audioCtx = new Ctx();
            const ctx = this.audioCtx!;
            if (ctx.state === 'suspended') ctx.resume();

            const golpe = (t0: number) => {
                // Parciales tipo campana sobre una fundamental brillante (timbre de mostrador).
                const fundamental = 1318; // ~Mi6
                const ratios = [1, 2.0, 3.01, 4.2];
                const pesos = [1, 0.5, 0.25, 0.12];
                ratios.forEach((r, i) => {
                    const osc = ctx.createOscillator();
                    const g = ctx.createGain();
                    osc.type = 'sine';
                    osc.frequency.value = fundamental * r;
                    const pico = 0.22 * pesos[i];
                    g.gain.setValueAtTime(0.0001, t0);
                    g.gain.exponentialRampToValueAtTime(pico, t0 + 0.005);
                    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.1);
                    osc.connect(g).connect(ctx.destination);
                    osc.start(t0);
                    osc.stop(t0 + 1.2);
                });
            };

            const ahora = ctx.currentTime;
            golpe(ahora);
            golpe(ahora + 0.18); // segundo toque: "ding-ding"
        } catch {
            // Sin audio disponible: se ignora (no es crítico).
        }
    }

    // Encabezado de la tarjeta: el nombre de la mesa o, cuando es SIN MESA
    // (venta facturada desde ventanilla), el número de venta (p.ej. "PPD001-VNT050").
    titulo(p: CocinaPedido): string {
        return p.CodigoMesa == null ? (p.NumeroVenta || p.NombreMesa) : p.NombreMesa;
    }

    // Tick de 1s para refrescar los cronómetros
    private tick = signal(0);
    private intervalId: any;
    private tickId: any;

    async ngOnInit() {
        await this.cargar();
        this.iniciarIntervalos();
        // Pausa el polling cuando la pestaña no esta visible y refresca al volver.
        document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    ngOnDestroy() {
        this.detenerIntervalos();
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    // Refresca el listado cada 10s para captar cambios casi en tiempo real (TC-797/807)
    // + tick de 1s para cronometros. El polling se pausa cuando la pestaña no está
    // visible (visibilitychange), así no gasta en reposo.
    private iniciarIntervalos() {
        if (!this.intervalId) {
            this.intervalId = setInterval(() => this.cargar(false), 10000);
        }
        if (!this.tickId) {
            this.tickId = setInterval(() => this.tick.update(v => v + 1), 1000);
        }
    }

    private detenerIntervalos() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
        if (this.tickId) {
            clearInterval(this.tickId);
            this.tickId = null;
        }
    }

    private onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
            this.cargar(false); // refresco inmediato al volver a la pestaña
            this.iniciarIntervalos();
        } else {
            this.detenerIntervalos();
        }
    };

    async cargar(conLoader: boolean = true) {
        if (conLoader) this.cargando.set(true);
        try {
            const res = await this.servicio.listar();
            const lista = res.success ? (res.data || []) : [];
            this.pedidos.set(lista);
            this.detectarNuevos(lista);
        } catch (error: any) {
            // El API responde 404 cuando no hay pedidos pendientes: lista vacía.
            if (error?.response?.status === 404) {
                this.pedidos.set([]);
                this.detectarNuevos([]);
            } else {
                this.servicioAlerta.MostrarError(error, 'No se pudieron cargar los pedidos de cocina');
                this.pedidos.set([]);
            }
        } finally {
            if (conLoader) this.cargando.set(false);
        }
    }

    // F5: suena la alerta cuando aparece un pedido NUEVO. No suena en la primera carga
    // (para no sonar por los que ya estaban). Ojo: por política del navegador, el audio
    // automático recién funciona una vez que hubo alguna interacción en la pantalla.
    private detectarNuevos(lista: CocinaPedido[]): void {
        const ids = new Set(
            lista.map(p => p.CodigoCocinaPedido).filter((x): x is number => x != null)
        );
        if (!this.primeraCargaCocina) {
            const hayNuevo = [...ids].some(id => !this.idsConocidos.has(id));
            if (hayNuevo) this.reproducirTimbre();
        }
        this.idsConocidos = ids;
        this.primeraCargaCocina = false;
    }

    // Milisegundos transcurridos desde que entró el pedido a cocina
    private msTranscurridos(p: CocinaPedido): number {
        if (!p.FechaInicio) return 0;
        const ms = Date.now() - new Date(p.FechaInicio).getTime();
        return isNaN(ms) || ms < 0 ? 0 : ms;
    }

    // Cronómetro HH:MM:SS
    tiempo(p: CocinaPedido): string {
        this.tick(); // dependencia para refrescar cada segundo
        const totalSeg = Math.floor(this.msTranscurridos(p) / 1000);
        const h = Math.floor(totalSeg / 3600);
        const m = Math.floor((totalSeg % 3600) / 60);
        const s = totalSeg % 60;
        const dos = (n: number) => n.toString().padStart(2, '0');
        return `${dos(h)}:${dos(m)}:${dos(s)}`;
    }

    // Color del encabezado según la antigüedad: verde < 5 min, naranja 5-15, rojo >= 15
    claseTiempo(p: CocinaPedido): string {
        this.tick();
        const min = this.msTranscurridos(p) / 60000;
        if (min >= 15) return 'cab-rojo';
        if (min >= 5) return 'cab-naranja';
        return 'cab-verde';
    }

    // Muestra la nota/observación del producto en un popup (tap-friendly para la pantalla de cocina).
    verNota(prod: CocinaProducto) {
        if (!prod.Observaciones) return;
        this.servicioAlerta.MostrarInfo(prod.Observaciones, `Nota — ${prod.NombreProducto}`);
    }

    async atender(p: CocinaPedido) {
        if (this.procesando() !== null) return;
        this.procesando.set(p.CodigoCocinaPedido);
        try {
            const res = await this.servicio.entregar(p.CodigoCocinaPedido);
            if (res.success) {
                this.servicioAlerta.MostrarToast('Pedido atendido', 'success');
                await this.cargar(false);
            } else {
                this.servicioAlerta.MostrarError(res.message);
            }
        } catch (error: any) {
            this.servicioAlerta.MostrarError(error, 'No se pudo marcar el pedido como atendido');
        } finally {
            this.procesando.set(null);
        }
    }
}
